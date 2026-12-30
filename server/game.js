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
    // A few extra picks so the last nominations are still real choices.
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
    // Rotate who opens each round so Player 1 isn't always first.
    const shift = (this.round - 1) % drafters.length;
    const ordered = drafters.slice(shift).concat(drafters.slice(0, shift));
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
    this.auction = { nominatorIdx: 0, lot: null, turnId: null, turnType: null, turnEndsAt: null };
    this.addLog(`Round ${this.round} started. ${this.name(this.seats[0])} opens.`);
    this.beginNomination(0);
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

  maxBid(pid) {
    const t = this.teams[pid];
    const slots = this.slotsLeft(pid);
    if (slots <= 0) return 0;
    // Keep 1 token for every other open slot.
    return t.tokensLeft - (slots - 1);
  }

  openItems() {
    return this.board.filter((b) => !b.ownerId);
  }

  addLog(text) {
    this.log.push({ t: Date.now(), text });
    if (this.log.length > 40) this.log.shift();
  }

  setTurn(pid, type) {
    const a = this.auction;
    a.turnId = pid;
    a.turnType = type;
    a.turnEndsAt = this.settings.timer ? Date.now() + this.settings.timer * 1000 : null;
    a.turnSeq = (a.turnSeq ?? 0) + 1;
  }

  draftDone() {
    return this.seats.every((s) => this.slotsLeft(s) <= 0) || this.openItems().length === 0;
  }

  beginNomination(fromIdx) {
    if (this.draftDone()) return this.finishDraft();
    const n = this.seats.length;
    for (let k = 0; k < n; k++) {
      const idx = (fromIdx + k) % n;
      const sid = this.seats[idx];
      if (this.slotsLeft(sid) > 0) {
        this.auction.nominatorIdx = idx;
        this.auction.lot = null;
        this.setTurn(sid, "nominate");
        return;
      }
    }
    this.finishDraft();
  }

  nominate(pid, itemId, bid) {
    const a = this.auction;
    if (this.phase !== "auction" || a.turnType !== "nominate" || a.turnId !== pid)
      return { error: "It isn't your turn to put a pick up." };
    const item = this.board.find((b) => b.id === itemId && !b.ownerId);
    if (!item) return { error: "That pick is already taken." };
    const amount = Math.floor(Number(bid));
    const max = this.maxBid(pid);
    if (!(amount >= 1 && amount <= max))
      return { error: `Your opening bid has to be between 1 and ${max}.` };
    a.lot = { itemId, highBid: amount, highBidderId: pid, active: [], lastActorIdx: a.nominatorIdx };
    // Everyone else who still needs picks joins the bidding, in seat order.
    a.lot.active = this.seats.filter((s) => s === pid || this.slotsLeft(s) > 0);
    this.addLog(`${this.name(pid)} put up ${item.name} at ${amount}.`);
    this.advanceBidding();
    this.touch();
    return {};
  }

  bid(pid, amount) {
    const a = this.auction;
    if (this.phase !== "auction" || a.turnType !== "bid" || a.turnId !== pid)
      return { error: "It isn't your turn to bid." };
    const amt = Math.floor(Number(amount));
    const max = this.maxBid(pid);
    if (!(amt > a.lot.highBid && amt <= max))
      return { error: `Bid more than ${a.lot.highBid}, up to ${max}.` };
    a.lot.highBid = amt;
    a.lot.highBidderId = pid;
    a.lot.lastActorIdx = this.seats.indexOf(pid);
    this.addLog(`${this.name(pid)} bid ${amt}.`);
    this.advanceBidding();
    this.touch();
    return {};
  }

  pass(pid, auto = false) {
    const a = this.auction;
    if (this.phase !== "auction" || a.turnType !== "bid" || a.turnId !== pid)
      return { error: "It isn't your turn." };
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
    lot.active = lot.active.filter(
      (s) => s === lot.highBidderId || this.maxBid(s) > lot.highBid
    );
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
    this.addLog(`${this.name(lot.highBidderId)} won ${item.name} for ${lot.highBid}.`);
    a.lastAward = { itemId: item.id, by: lot.highBidderId, price: lot.highBid, at: Date.now() };
    a.lot = null;
    this.beginNomination(a.nominatorIdx + 1);
  }

  // Called when a turn timer runs out, or when the host skips a stuck player.
  autoAct() {
    const a = this.auction;
    if (this.phase !== "auction" || !a?.turnId) return;
    const pid = a.turnId;
    if (a.turnType === "nominate") {
      const item = this.openItems()[0];
      this.addLog(`${this.name(pid)} ran out of time, so ${item.name} went up at 1.`);
      this.nominate(pid, item.id, 1);
    } else {
      this.pass(pid, true);
    }
  }

  finishDraft() {
    this.phase = "showdown";
    this.auction = { ...this.auction, turnId: null, turnType: null, turnEndsAt: null, lot: null };
    this.addLog("The draft is done. Showdown time.");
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
      board: this.board,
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
