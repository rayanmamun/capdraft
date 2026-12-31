// Core CapDraft game rules. Pure state + methods; no networking here.
import crypto from "node:crypto";

export const LIMITS = {
  maxPlayers: 12,
  nameLen: 20,
  promptLen: 120,
  pitchLen: 140,
  budgets: [15, 20, 50],
  rosters: [3, 4, 5],
  timers: [0, 30, 60], // seconds per turn; 0 = no timer
};

const id = () => crypto.randomBytes(6).toString("hex");
const secret = () => crypto.randomBytes(16).toString("hex");

export const REVEAL_MS = Number(process.env.REVEAL_MS || 2500); // drumroll before each pick

export const cleanText = (s, max) =>
  String(s ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);

export class Room {
  constructor(code) {
    this.code = code;
    this.createdAt = Date.now();
    this.lastActive = Date.now();
    this.hostId = null;
    this.players = new Map(); // id -> player (players and spectators)
    this.settings = {
      prompt: "All-time NBA starting five",
      budget: 20,
      roster: 5,
      timer: 30,
    };
    this.phase = "lobby"; // lobby | auction | showdown | judging | results
    this.round = 0;
    this.roundsCompleted = 0;
    this.board = []; // {id, name, blurb, ownerId, price}
    this.boardSource = null; // "ai" | "standin"
    this.boardPrompt = null;
    this.seats = []; // player ids drafting this round, in turn order
    this.teams = {}; // playerId -> {tokensLeft, picks: [itemId]}
    this.auction = null;
    this.pitches = {};
    this.verdict = null;
    this.busy = null; // "board" | "judge" | null — an AI call is running
    this.log = [];
    this.aiCalls = 0;
  }

  touch() {
    this.lastActive = Date.now();
  }

  // ---------- people ----------
  addPerson(name, spectator) {
    const n = cleanText(name, LIMITS.nameLen);
    if (!n) return { error: "Pick a display name first." };
    const taken = [...this.players.values()].some(
      (p) => p.name.toLowerCase() === n.toLowerCase()
    );
    if (taken) return { error: `Someone here is already called ${n}. Try another name.` };
    if (!spectator && this.drafters().length >= LIMITS.maxPlayers)
      return { error: "This room is full (12 players). You can still watch." };
    const p = {
      id: id(),
      token: secret(),
      name: n,
      spectator: !!spectator,
      connected: true,
      wins: 0,
      joinedAt: Date.now(),
    };
    this.players.set(p.id, p);
    if (!this.hostId && !p.spectator) this.hostId = p.id;
    this.touch();
    return { player: p };
  }

  drafters() {
    return [...this.players.values()].filter((p) => !p.spectator);
  }

  reassignHostIfNeeded() {
    const host = this.players.get(this.hostId);
    if (host && host.connected && !host.spectator) return false;
    const next = this.drafters()
      .filter((p) => p.connected)
      .sort((a, b) => a.joinedAt - b.joinedAt)[0];
    if (next && next.id !== this.hostId) {
      this.hostId = next.id;
      return true;
    }
    return false;
  }

  isHost(pid) {
    return pid === this.hostId;
  }

  // ---------- lobby ----------
  updateSettings(pid, s) {
    if (!this.isHost(pid)) return { error: "Only the host can change the settings." };
    if (this.phase !== "lobby") return { error: "Settings are locked during a round." };
    if (s.prompt !== undefined) {
      const p = cleanText(s.prompt, LIMITS.promptLen);
      if (p) this.settings.prompt = p;
    }
    if (LIMITS.budgets.includes(Number(s.budget))) this.settings.budget = Number(s.budget);
    if (LIMITS.rosters.includes(Number(s.roster))) this.settings.roster = Number(s.roster);
    if (LIMITS.timers.includes(Number(s.timer))) this.settings.timer = Number(s.timer);
    this.touch();
    return {};
  }

  boardSizeNeeded() {
    const n = Math.max(2, this.drafters().length);
    return n * this.settings.roster;
  }

  boardSizeToGenerate() {
    // A few extra picks, so nobody can work out what's left near the end.
    return Math.min(70, this.boardSizeNeeded() + Math.max(4, this.drafters().length));
  }

  setBoard(items, source, prompt) {
    this.board = items.map((it) => ({
      id: id(),
      name: cleanText(it.name, 60),
      blurb: cleanText(it.blurb, 90),
      ownerId: null,
      price: null,
    }));
    this.boardSource = source;
    this.boardPrompt = prompt;
    this.touch();
  }

  replaceItem(itemId, item) {
    const it = this.board.find((b) => b.id === itemId);
    if (!it) return;
    it.name = cleanText(item.name, 60);
    it.blurb = cleanText(item.blurb, 90);
  }

  // ---------- round start ----------
  nextStarterIndex(drafters) {
    if (this.lastStarterJoinedAt == null) return 0;
    const next = drafters.findIndex((p) => p.joinedAt > this.lastStarterJoinedAt);
    return next === -1 ? 0 : next;
  }

  nextStarterId() {
    const d = this.drafters().filter((p) => p.connected).sort((a, b) => a.joinedAt - b.joinedAt);
    return d.length ? d[this.nextStarterIndex(d)].id : null;
  }

  startRound(pid) {
    if (!this.isHost(pid)) return { error: "Only the host can start the draft." };
    if (this.phase !== "lobby") return { error: "A round is already running." };
    if (this.busy) return { error: "Hang on, the board is still being built." };
    const drafters = this.drafters()
      .filter((p) => p.connected)
      .sort((a, b) => a.joinedAt - b.joinedAt);
    if (drafters.length < 2) return { error: "You need at least 2 players to start." };
    if (!this.board.length || this.boardPrompt !== this.settings.prompt)
      return { error: "Build the board for this prompt first." };
    const need = drafters.length * this.settings.roster;
    if (this.board.length < need)
      return {
        error: `The board has ${this.board.length} picks but ${drafters.length} players need ${need}. Rebuild the board.`,
      };

    this.round += 1;
    // Each game starts with the next player after last game's starter (in join order),
    // so everyone gets to open a draft. Works even if people join or leave between games.
    const shift = this.nextStarterIndex(drafters);
    const ordered = drafters.slice(shift).concat(drafters.slice(0, shift));
    this.lastStarterJoinedAt = ordered[0].joinedAt;
    this.seats = ordered.map((p) => p.id);
    this.teams = {};
    for (const sid of this.seats) this.teams[sid] = { tokensLeft: this.settings.budget, picks: [] };
    for (const it of this.board) {
      it.ownerId = null;
      it.price = null;
    }
    this.pitches = {};
    this.verdict = null;
    this.log = [];
    this.phase = "auction";
    // Picks come up one at a time. There is no reveal order stored anywhere: the server
    // draws each pick at random only at the moment it comes up (see beginLot).
    this.auction = { revealedIds: new Set(), revealed: 0, openerIdx: 0, lot: null, turnId: null, turnType: null, turnEndsAt: null };
    this.addLog(`Round ${this.round} started. ${this.name(this.seats[0])} opens the first pick.`);
    this.beginLot(0);
    this.touch();
    return {};
  }

  // ---------- auction helpers ----------
  name(pid) {
    return this.players.get(pid)?.name ?? "Someone";
  }

  slotsLeft(pid) {
    return this.settings.roster - this.teams[pid].picks.length;
  }

  // Players can bid every token they have left. Going all-in early can leave
  // empty slots at the end, and that's part of the game.
  maxBid(pid) {
    return this.slotsLeft(pid) > 0 ? this.teams[pid].tokensLeft : 0;
  }

  canAct(pid) {
    return this.maxBid(pid) >= 1;
  }

  openItems() {
    return this.board.filter((b) => !b.ownerId);
  }

  // Picks that haven't come up yet this round.
  unrevealed() {
    const seen = this.auction?.revealedIds;
    return this.board.filter((b) => !seen?.has(b.id));
  }

  // Draw the next pick at random from those still hidden, right when it's needed.
  drawNextPick() {
    const left = this.unrevealed();
    if (!left.length) return null;
    const item = left[crypto.randomInt(left.length)];
    this.auction.revealedIds.add(item.id);
    return item.id;
  }

  addLog(text) {
    this.log.push({ t: Date.now(), text });
    if (this.log.length > 40) this.log.shift();
  }

  setTurn(pid, type, ms) {
    const a = this.auction;
    a.turnId = pid;
    a.turnType = type;
    const wait = ms ?? (this.settings.timer ? this.settings.timer * 1000 : null);
    a.turnEndsAt = wait ? Date.now() + wait : null;
    a.turnSeq = (a.turnSeq ?? 0) + 1;
  }

  // Out of tokens but still has empty slots: gets the next picks for free.
  isBroke(pid) {
    return this.slotsLeft(pid) > 0 && this.teams[pid].tokensLeft < 1;
  }

  draftDone() {
    return !this.seats.some((s) => this.slotsLeft(s) > 0) || this.unrevealed().length === 0;
  }

  // Reveal the next hidden pick. The opener (rotating each pick) must open the bidding.
  // Two cases skip the bidding so nobody waits:
  // - a player who is out of tokens with empty slots is auto-drafted the next pick, for free;
  // - if only one player can still bid, they get the pick for 1 token (the lowest opening bid).
  beginLot(fromIdx) {
    const a = this.auction;
    if (this.draftDone()) return this.finishDraft();
    const n = this.seats.length;
    a.nextFrom = fromIdx;
    const autoLot = (sid, price, reason) => {
      const itemId = this.drawNextPick();
      a.revealed += 1;
      a.lot = { itemId, highBid: price, highBidderId: sid, active: [sid], lastActorIdx: this.seats.indexOf(sid), auto: reason };
      this.setTurn(sid, "reveal", REVEAL_MS);
    };
    for (let k = 0; k < n; k++) {
      const sid = this.seats[(fromIdx + k) % n];
      if (this.isBroke(sid)) return autoLot(sid, 0, "broke");
    }
    const bidders = this.seats.filter((s) => this.canAct(s));
    if (bidders.length === 1) return autoLot(bidders[0], 1, "alone");
    for (let k = 0; k < n; k++) {
      const idx = (fromIdx + k) % n;
      const sid = this.seats[idx];
      if (this.canAct(sid)) {
        const itemId = this.drawNextPick();
        a.openerIdx = idx;
        a.revealed += 1;
        a.lot = {
          itemId,
          highBid: 0,
          highBidderId: null,
          active: this.seats.filter((s) => this.canAct(s)),
          lastActorIdx: idx,
        };
        this.setTurn(sid, "reveal", REVEAL_MS);
        return;
      }
    }
    this.finishDraft();
  }

  // Called when the reveal drumroll ends.
  openLot() {
    const a = this.auction;
    const item = this.board.find((b) => b.id === a.lot.itemId);
    if (a.lot.auto) {
      const who = this.name(a.lot.highBidderId);
      this.addLog(
        a.lot.auto === "broke"
          ? `Revealed: ${item.name}. ${who} is out of tokens, so it's auto-drafted to them for free.`
          : `Revealed: ${item.name}. ${who} is the only one who can still bid, so it's theirs for 1.`
      );
      return this.award();
    }
    this.addLog(`Revealed: ${item.name}. ${this.name(a.turnId)} opens the bidding.`);
    this.setTurn(a.turnId, "open");
  }

  bid(pid, amount) {
    const a = this.auction;
    if (this.phase !== "auction" || !["open", "bid"].includes(a.turnType) || a.turnId !== pid)
      return { error: "It isn't your turn to bid." };
    const amt = Math.floor(Number(amount));
    const max = this.maxBid(pid);
    const min = a.lot.highBid + 1;
    if (!(amt >= min && amt <= max)) return { error: `Bid between ${min} and ${max}.` };
    const opening = a.turnType === "open";
    a.lot.highBid = amt;
    a.lot.highBidderId = pid;
    a.lot.lastActorIdx = this.seats.indexOf(pid);
    const item = this.board.find((b) => b.id === a.lot.itemId);
    this.addLog(opening ? `${this.name(pid)} opened ${item.name} at ${amt}.` : `${this.name(pid)} bid ${amt}.`);
    this.advanceBidding();
    this.touch();
    return {};
  }

  pass(pid, auto = false) {
    const a = this.auction;
    if (this.phase !== "auction" || a.turnType !== "bid" || a.turnId !== pid)
      return { error: a.turnType === "open" && a.turnId === pid ? "You open this one, so you can't pass." : "It isn't your turn." };
    a.lot.active = a.lot.active.filter((s) => s !== pid);
    a.lot.lastActorIdx = this.seats.indexOf(pid);
    this.addLog(`${this.name(pid)} ${auto ? "ran out of time and passed" : "passed"}.`);
    this.advanceBidding();
    this.touch();
    return {};
  }

  advanceBidding() {
    const a = this.auction;
    const lot = a.lot;
    // Drop anyone who can't top the current bid.
    lot.active = lot.active.filter((s) => s === lot.highBidderId || this.maxBid(s) > lot.highBid);
    const others = lot.active.filter((s) => s !== lot.highBidderId);
    if (others.length === 0) return this.award();
    const n = this.seats.length;
    for (let k = 1; k <= n; k++) {
      const sid = this.seats[(lot.lastActorIdx + k) % n];
      if (others.includes(sid)) {
        this.setTurn(sid, "bid");
        return;
      }
    }
    this.award();
  }

  award() {
    const a = this.auction;
    const lot = a.lot;
    const item = this.board.find((b) => b.id === lot.itemId);
    item.ownerId = lot.highBidderId;
    item.price = lot.highBid;
    const t = this.teams[lot.highBidderId];
    t.tokensLeft -= lot.highBid;
    t.picks.push(item.id);
    if (!lot.auto) this.addLog(`${this.name(lot.highBidderId)} won ${item.name} for ${lot.highBid}.`);
    a.lastAward = { itemId: item.id, by: lot.highBidderId, price: lot.highBid, at: Date.now(), auto: lot.auto || null };
    a.lot = null;
    // Auto picks don't use up anyone's turn to open, so the opener rotation carries on.
    this.beginLot(lot.auto ? a.nextFrom : a.openerIdx + 1);
  }

  // Called when a turn timer runs out, or when the host skips a stuck player.
  autoAct() {
    const a = this.auction;
    if (this.phase !== "auction" || !a?.turnId) return;
    const pid = a.turnId;
    if (a.turnType === "reveal") return this.openLot();
    if (a.turnType === "open") {
      this.addLog(`${this.name(pid)} ran out of time, so it opens at 1.`);
      this.bid(pid, 1);
    } else {
      this.pass(pid, true);
    }
  }

  finishDraft() {
    this.phase = "showdown";
    this.auction = { ...this.auction, turnId: null, turnType: null, turnEndsAt: null, lot: null };
    const short = this.seats.filter((s) => this.slotsLeft(s) > 0).map((s) => this.name(s));
    this.addLog(
      short.length
        ? `The draft is done. The board ran out before ${short.join(", ")} filled every slot. Showdown time.`
        : "The draft is done. Showdown time."
    );
  }

  // ---------- showdown & verdict ----------
  submitPitch(pid, text) {
    if (this.phase !== "showdown") return { error: "Pitches are only open during the Showdown." };
    if (!this.seats.includes(pid)) return { error: "Only drafters can pitch." };
    this.pitches[pid] = cleanText(text, LIMITS.pitchLen);
    this.touch();
    return {};
  }

  teamsForJudge() {
    return this.seats.map((sid, i) => ({
      team: `T${i + 1}`,
      playerId: sid,
      name: this.name(sid),
      tokensLeft: this.teams[sid].tokensLeft,
      pitch: this.pitches[sid] || "",
      picks: this.teams[sid].picks.map((iid) => {
        const it = this.board.find((b) => b.id === iid);
        return { name: it.name, blurb: it.blurb, price: it.price };
      }),
    }));
  }

  setVerdict(v, source) {
    this.verdict = { ...v, source };
    const winner = this.players.get(v.winnerId);
    if (winner) winner.wins += 1;
    this.phase = "results";
    this.roundsCompleted += 1;
    this.touch();
  }

  backToLobby(pid) {
    if (!this.isHost(pid)) return { error: "Only the host can start another round." };
    if (this.phase !== "results") return { error: "Finish this round first." };
    this.phase = "lobby";
    this.auction = null;
    this.touch();
    return {};
  }

  // Picks stay secret until they come up. In the lobby only the host can peek (to reroll or
  // swap), and they see the picks in A to Z order, which says nothing about the reveal order
  // (that isn't decided until each pick comes up). Hidden picks carry no id, so nobody can
  // match them to what the host saw.
  boardFor(forId) {
    const hidden = { hidden: true };
    if (this.phase === "lobby") {
      if (!this.isHost(forId)) return this.board.map(() => hidden);
      return [...this.board].sort((x, y) => x.name.localeCompare(y.name, undefined, { sensitivity: "base" }));
    }
    if (this.phase !== "auction") return this.board;
    const a = this.auction;
    return this.board.map((b) => {
      if (b.ownerId) return b;
      if (a.lot?.itemId === b.id && a.turnType !== "reveal") return b;
      return hidden;
    });
  }

  // ---------- what each client sees ----------
  view(forId) {
    const me = this.players.get(forId);
    const a = this.auction;
    return {
      code: this.code,
      phase: this.phase,
      round: this.round,
      roundsCompleted: this.roundsCompleted,
      settings: this.settings,
      limits: LIMITS,
      boardSizeNeeded: this.boardSizeNeeded(),
      nextStarterId: this.phase === "lobby" ? this.nextStarterId() : null,
      busy: this.busy,
      you: me
        ? { id: me.id, name: me.name, spectator: me.spectator, isHost: this.isHost(me.id) }
        : null,
      players: [...this.players.values()]
        .sort((x, y) => x.joinedAt - y.joinedAt)
        .map((p) => ({
          id: p.id,
          name: p.name,
          spectator: p.spectator,
          connected: p.connected,
          wins: p.wins,
          isHost: this.isHost(p.id),
          seated: this.seats.includes(p.id) && this.phase !== "lobby",
        })),
      board: this.boardFor(forId),
      boardTotal: this.board.length,
      boardSource: this.boardSource,
      boardPrompt: this.boardPrompt,
      seats: this.phase === "lobby" ? [] : this.seats,
      teams: this.phase === "lobby" ? {} : this.teams,
      maxBids:
        this.phase === "auction"
          ? Object.fromEntries(this.seats.map((s) => [s, this.maxBid(s)]))
          : {},
      auction:
        this.phase === "auction" && a
          ? {
              turnId: a.turnId,
              turnType: a.turnType,
              turnEndsAt: a.turnEndsAt,
              lot: a.lot,
              lastAward: a.lastAward ?? null,
              revealed: a.revealed,
              hiddenLeft: this.unrevealed().length,
              seq: a.turnSeq,
            }
          : null,
      pitches: this.phase === "lobby" ? {} : this.pitches,
      verdict: this.verdict,
      log: this.log.slice(-8),
      serverNow: Date.now(),
    };
  }
}
