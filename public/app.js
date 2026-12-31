/* CapDraft browser client. Plain JS, no build step. */
(() => {
  "use strict";

  const PRESETS = [
    "All-time NBA starting five",
    "Toronto patio crawl",
    "Zombie apocalypse crew",
    "Best superpowers",
    "Worst possible roommate traits",
    "Ultimate road trip snacks",
  ];

  const app = document.getElementById("app");
  const toastEl = document.getElementById("toast");
  const socket = io({ transports: ["websocket", "polling"] });

  const pathCode = (location.pathname.match(/^\/r\/([A-Za-z]{4})\/?$/) || [])[1];
  const params = new URLSearchParams(location.search);
  const watchMode = params.has("watch");
  if (watchMode) document.body.classList.add("screen");

  let S = null; // latest room state from the server
  let clockOffset = 0;
  let screen = pathCode ? "connecting" : "home";
  const ui = {
    name: localStorage.getItem("capdraft:name") || "",
    joinCode: "",
    customPrompt: "",
    selected: null,
    poppedFor: null,
    bid: 1,
    bidKey: null,
    pitch: "",
    pitchSavedFor: null,
    lastAwardShown: null,
  };

  // ---------- storage ----------
  const tokens = () => JSON.parse(localStorage.getItem("capdraft:tokens") || "{}");
  const saveToken = (code, token) => {
    const t = tokens();
    t[code] = token;
    localStorage.setItem("capdraft:tokens", JSON.stringify(t));
  };

  // ---------- tiny DOM helper (text is always set as text, never HTML) ----------
  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v === false || v == null) continue;
      if (k === "class") el.className = v;
      else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else if (k === "value") el.value = v;
      else el.setAttribute(k, v === true ? "" : v);
    }
    for (const kid of kids.flat(Infinity)) {
      if (kid == null || kid === false) continue;
      el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
    }
    return el;
  }

  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add("show");
    clearTimeout(toast.t);
    toast.t = setTimeout(() => toastEl.classList.remove("show"), 3200);
  }

  const roomLink = () => `${location.origin}/r/${S.code}`;
  async function shareLink() {
    const url = roomLink();
    if (navigator.share) {
      try {
        await navigator.share({ title: "Join my CapDraft room", text: `Join my CapDraft room (${S.code})`, url });
        return;
      } catch (e) {
        if (e.name === "AbortError") return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      toast("Link copied. Paste it in your group chat.");
    } catch {
      prompt("Copy this link", url);
    }
  }

  // ---------- socket ----------
  socket.on("connect", () => {
    if (pathCode) {
      const code = pathCode.toUpperCase();
      const token = tokens()[code];
      if (token) socket.emit("room:join", { code, token });
      else if (screen === "connecting") {
        screen = "join";
        render();
      }
    }
  });
  socket.on("disconnect", () => toast("Reconnecting…"));
  socket.on("joined", ({ code, token }) => {
    saveToken(code, token);
    if (location.pathname !== `/r/${code}`) history.replaceState(null, "", `/r/${code}${location.search}`);
    screen = "room";
  });
  socket.on("state", (st) => {
    clockOffset = st.serverNow - Date.now();
    const prevPhase = S?.phase;
    S = st;
    screen = "room";
    if (prevPhase !== st.phase) {
      ui.selected = null;
      window.scrollTo({ top: 0 });
    }
    render();
  });
  socket.on("toast", toast);
  socket.on("room:missing", () => {
    screen = "missing";
    render();
  });
  socket.on("room:needName", () => {
    screen = "join";
    render();
  });
  socket.on("room:replaced", () => {
    screen = "replaced";
    render();
  });

  const send = (event, payload) => socket.emit(event, payload);

  // ---------- render with focus/scroll kept ----------
  function render() {
    const active = document.activeElement;
    const key = active?.dataset?.key;
    const sel = key && "selectionStart" in active ? [active.selectionStart, active.selectionEnd] : null;
    app.replaceChildren(view());
    if (key) {
      const again = app.querySelector(`[data-key="${key}"]`);
      if (again) {
        again.focus({ preventScroll: true });
        if (sel) try { again.setSelectionRange(...sel); } catch {}
      }
    }
    tick();
  }

  function view() {
    if (screen === "home") return viewHome();
    if (screen === "join") return viewJoin();
    if (screen === "missing") return viewMessage("That room doesn't exist anymore", "Rooms close after a few hours of no play. Start a new one.");
    if (screen === "replaced") return viewMessage("You opened this room in another tab", "Keep playing there, or reload this page to play here.");
    if (screen === "connecting" || !S) return h("p", { class: "muted center pad" }, "Connecting…");
    const phase = S.phase;
    if (phase === "lobby") return viewLobby();
    if (phase === "auction") return viewAuction();
    if (phase === "showdown") return viewShowdown();
    if (phase === "judging") return viewJudging();
    if (phase === "results") return viewResults();
    return h("p", {}, "…");
  }

  // ---------- shared bits ----------
  const me = () => S.you;
  const isHost = () => S.you?.isHost;
  const nameOf = (pid) => S.players.find((p) => p.id === pid)?.name ?? "Someone";
  const hostName = () => S.players.find((p) => p.isHost)?.name ?? "the host";
  const iDraft = () => S.seats.includes(S.you?.id);

  function header(extra) {
    return h(
      "div",
      { class: "row between", style: "margin-bottom:12px" },
      h("div", { class: "logo", style: "font-size:24px" }, "Cap", h("span", {}, "Draft")),
      h(
        "div",
        { class: "row" },
        extra,
        h("span", { class: "tag" }, `Room ${S.code}`),
        h("button", { class: "small ghost", onclick: shareLink }, "Invite")
      )
    );
  }

  function aiTag(source) {
    return source === "ai"
      ? h("span", { class: "tag ai" }, "AI")
      : h("span", { class: "tag warn", title: "The AI isn't switched on yet, so this is placeholder content." }, "Stand-in");
  }

  function dock(...kids) {
    return h("div", { class: "dock" }, h("div", { class: "inner stack" }, kids));
  }

  function nameInput() {
    return h("input", {
      type: "text",
      "data-key": "name",
      placeholder: "Your display name",
      maxlength: 20,
      autocomplete: "nickname",
      value: ui.name,
      oninput: (e) => {
        ui.name = e.target.value;
        localStorage.setItem("capdraft:name", ui.name);
      },
    });
  }

  // ---------- home & join ----------
  function viewHome() {
    return h(
      "div",
      { class: "stack" },
      h("div", { class: "card hero stack" },
        h("div", { class: "logo" }, "Cap", h("span", {}, "Draft")),
        h("p", {}, "Draft a squad on a token budget with your friends, then let the AI Judge crown a winner. No app, no sign-up."),
        h("label", {}, "Your name"),
        nameInput(),
        h("button", {
          class: "primary block",
          onclick: () => (ui.name.trim() ? send("room:create", { name: ui.name }) : toast("Pick a display name first.")),
        }, "Start a room")
      ),
      h("div", { class: "card stack" },
        h("label", {}, "Got a room code?"),
        h("div", { class: "row" },
          h("input", {
            type: "text", class: "code grow", "data-key": "joincode", maxlength: 4, placeholder: "ABCD", value: ui.joinCode,
            oninput: (e) => (ui.joinCode = e.target.value.toUpperCase()),
          }),
          h("button", {
            onclick: () => {
              if (ui.joinCode.length !== 4) return toast("Room codes are 4 letters.");
              location.href = `/r/${ui.joinCode}`;
            },
          }, "Join")
        )
      ),
      h("p", { class: "muted small center" }, "Prototype for beta testing. Rooms reset when the server restarts.")
    );
  }

  function viewJoin() {
    const code = pathCode.toUpperCase();
    const join = (spectator) => {
      if (!ui.name.trim()) return toast("Pick a display name first.");
      send("room:join", { code, name: ui.name, spectator });
    };
    return h(
      "div",
      { class: "stack" },
      h("div", { class: "card hero stack" },
        h("div", { class: "logo" }, "Cap", h("span", {}, "Draft")),
        h("p", {}, `You're invited to room ${code}. Pick a name and you're in.`),
        nameInput(),
        h("button", { class: "primary block", onclick: () => join(watchMode) }, watchMode ? "Open the big screen" : "Join the game"),
        !watchMode && h("button", { class: "ghost block", onclick: () => join(true) }, "Just watch")
      )
    );
  }

  function viewMessage(title, body) {
    return h("div", { class: "card stack center" },
      h("h2", {}, title),
      h("p", { class: "muted" }, body),
      h("button", { class: "primary", onclick: () => (location.href = "/") }, "Start a new room")
    );
  }

  // ---------- lobby ----------
  function seg(values, current, label, fmt, onPick, disabled) {
    return h("div", {},
      h("label", {}, label),
      h("div", { class: "seg" },
        values.map((v) =>
          h("button", { class: v === current ? "on" : "", disabled, onclick: () => onPick(v) }, fmt(v))
        )
      )
    );
  }

  function viewLobby() {
    const host = isHost();
    const st = S.settings;
    const drafters = S.players.filter((p) => !p.spectator);
    const watchers = S.players.filter((p) => p.spectator);
    const boardReady = S.board.length && S.boardPrompt === st.prompt;
    const boardBigEnough = S.board.length >= S.boardSizeNeeded;
    const canStart = host && drafters.filter((p) => p.connected).length >= 2 && boardReady && boardBigEnough && !S.busy;
    const set = (patch) => send("settings:update", patch);

    const people = h("div", { class: "card stack" },
      h("div", { class: "row between" },
        h("h3", {}, `Players (${drafters.length}/12)`),
        S.roundsCompleted > 0 && h("span", { class: "muted small" }, "Round wins shown")
      ),
      h("div", { class: "people" },
        drafters.map((p) =>
          h("span", { class: `person ${p.connected ? "" : "off"} ${p.id === me().id ? "me" : ""}` },
            p.isHost ? "👑 " : "", p.name, S.roundsCompleted > 0 ? ` · ${p.wins}` : "")
        )
      ),
      watchers.length > 0 && h("p", { class: "muted small" }, `Watching: ${watchers.map((p) => p.name).join(", ")}`),
      drafters.length < 2 && h("p", { class: "muted small" }, "You need at least 2 players. Send the invite link to your group chat."),
      drafters.length >= 2 && S.nextStarterId && h("p", { class: "muted small", style: "margin:0" },
        `${S.nextStarterId === me().id ? "You open" : `${nameOf(S.nextStarterId)} opens`} the first pick this game. The first pick moves to the next player each game.`),
      h("div", { class: "row" },
        h("button", { class: "primary grow", onclick: shareLink }, "Share invite link"),
        h("a", { href: `${roomLink()}?watch=1`, target: "_blank", class: "muted small" }, "Big screen view")
      )
    );

    const settings = h("div", { class: "card stack" },
      h("h3", {}, "The draft"),
      h("div", {},
        h("label", {}, "Prompt"),
        host
          ? h("div", { class: "stack" },
              h("div", { class: "chips" },
                PRESETS.map((p) => h("button", { class: p === st.prompt ? "on" : "", onclick: () => set({ prompt: p }) }, p))
              ),
              h("div", { class: "row" },
                h("input", {
                  type: "text", class: "grow", "data-key": "prompt", maxlength: S.limits.promptLen,
                  placeholder: "Or type your own prompt", value: ui.customPrompt,
                  oninput: (e) => (ui.customPrompt = e.target.value),
                  onkeydown: (e) => e.key === "Enter" && ui.customPrompt.trim() && set({ prompt: ui.customPrompt }),
                }),
                h("button", { onclick: () => (ui.customPrompt.trim() ? set({ prompt: ui.customPrompt }) : toast("Type a prompt first.")) }, "Use")
              )
            )
          : h("p", { style: "font-weight:700" }, st.prompt)
      ),
      host && h("p", { class: "small" }, "Current prompt: ", h("b", {}, st.prompt)),
      seg(S.limits.budgets, st.budget, "Token budget", (v) => `${v}`, (v) => set({ budget: v }), !host),
      seg(S.limits.rosters, st.roster, "Picks per team", (v) => `${v}`, (v) => set({ roster: v }), !host),
      seg(S.limits.timers, st.timer, "Time per turn", (v) => (v ? `${v}s` : "No timer"), (v) => set({ timer: v }), !host)
    );

    let boardCard;
    if (S.busy === "board") {
      boardCard = h("div", { class: "card center" }, h("div", { class: "spinner" }), h("p", {}, "Building the draft board…"));
    } else if (!boardReady) {
      boardCard = h("div", { class: "card stack" },
        h("h3", {}, "Draft board"),
        h("p", { class: "muted" }, host ? "Build a board for this prompt. Picks have no prices: your bids decide what they cost." : `Waiting for ${hostName()} to build the board.`),
        host && h("button", { class: "primary block", onclick: () => send("board:generate") }, "Build the board")
      );
    } else {
      const list = h("div", { class: "board", style: "margin-top:8px" },
        S.board.map((it) =>
          h("div", { class: "item" },
            h("div", { class: "grow" }, h("div", { class: "name" }, it.name), h("div", { class: "blurb" }, it.blurb)),
            h("button", { class: "small ghost", disabled: !!S.busy, onclick: () => send("board:swap", { itemId: it.id }), title: "Swap this pick" }, S.busy === "swap" ? "…" : "Swap")
          )
        )
      );
      boardCard = h("div", { class: "card stack" },
        h("div", { class: "row between" },
          h("div", { class: "row" }, h("h3", {}, `Draft board ready (${S.board.length} secret picks)`), aiTag(S.boardSource)),
          host && h("button", { class: "small ghost", disabled: !!S.busy, onclick: () => send("board:generate") }, "Reroll all")
        ),
        h("p", { class: "muted small", style: "margin:0" }, "The picks stay hidden and come up one at a time during the draft, in a random order."),
        !boardBigEnough && h("p", { class: "small", style: "color:var(--accent)" },
          `${drafters.length} players need ${S.boardSizeNeeded} picks. ${host ? "Reroll to make a bigger board." : ""}`),
        S.boardSource !== "ai" && h("p", { class: "muted small", style: "margin:0" }, "Stand-in board: the AI isn't switched on yet, so this comes from a short built-in list."),
        host && h("details", { open: ui.peek || null, ontoggle: (e) => (ui.peek = e.target.open) },
          h("summary", { class: "muted small" }, "Peek at the board to swap picks (A to Z, not the reveal order)"),
          list
        )
      );
    }

    return h("div", { class: "stack" },
      header(),
      people,
      settings,
      boardCard,
      dock(
        host
          ? h("button", { class: "primary block", disabled: !canStart, onclick: () => send("game:start") },
              canStart ? "Start the draft" : drafters.length < 2 ? "Waiting for players" : !boardReady ? "Build the board first" : "Start the draft")
          : h("p", { class: "center muted" }, me().spectator ? "You're watching. The draft starts soon." : `Waiting for ${hostName()} to start the draft.`)
      )
    );
  }

  // ---------- auction ----------
  function clockEl(deadline) {
    if (!deadline) return null;
    return h("span", { class: "clock", "data-deadline": deadline }, "");
  }

  function tick() {
    const now = Date.now() + clockOffset;
    for (const el of document.querySelectorAll("[data-deadline]")) {
      const left = Math.max(0, Math.ceil((Number(el.dataset.deadline) - now) / 1000));
      el.textContent = `${left}s`;
      el.classList.toggle("low", left <= 5);
    }
  }
  setInterval(tick, 250);

  function teamCard(pid, opts = {}) {
    const t = S.teams[pid];
    const items = t.picks.map((iid) => S.board.find((b) => b.id === iid));
    const spentPct = Math.round(((S.settings.budget - t.tokensLeft) / S.settings.budget) * 100);
    const player = S.players.find((p) => p.id === pid);
    return h("div", { class: `team ${opts.turn ? "turn" : ""} ${opts.win ? "win" : ""}` },
      h("div", { class: "row between" },
        h("span", { class: "tname" }, opts.win ? "🏆 " : "", nameOf(pid), pid === me()?.id ? " (you)" : "", player && !player.connected ? " 💤" : ""),
        h("span", { class: "muted small" }, `${t.tokensLeft} left`)
      ),
      h("div", { class: "bar" }, h("div", { style: `width:${spentPct}%` })),
      h("ul", {},
        items.map((it) => h("li", {}, h("span", {}, it.name), h("span", {}, it.price))),
        Array.from({ length: S.settings.roster - items.length }, () => h("li", { class: "empty" }, h("span", {}, "—")))
      ),
      opts.pitch && h("p", { class: "small", style: "margin:8px 0 0" }, `“${opts.pitch}”`)
    );
  }

  function viewAuction() {
    const a = S.auction;
    const myId = me().id;
    const myTurn = a.turnId === myId;
    const drafting = iDraft();
    const revealing = a.turnType === "reveal";
    const lotItem = a.lot && !revealing ? S.board.find((b) => b.id === a.lot.itemId) : null;
    const myMax = S.maxBids[myId] ?? 0;
    const myTeam = S.teams[myId];
    const minBid = a.lot ? a.lot.highBid + 1 : 1;

    // Reset the bid amount whenever the lot or its price changes.
    const key = a.lot ? `${a.lot.itemId}:${a.lot.highBid}:${a.turnType}` : `none:${a.seq}`;
    if (ui.bidKey !== key) {
      ui.bidKey = key;
      ui.bid = Math.min(myMax, minBid);
    }

    const justSold = a.lastAward && Date.now() + clockOffset - a.lastAward.at < 4000 ? a.lastAward : null;
    const soldItem = justSold && S.board.find((b) => b.id === justSold.itemId);
    const popNow = lotItem && ui.poppedFor !== lotItem.id;
    if (lotItem) ui.poppedFor = lotItem.id;

    let lotBody;
    if (revealing) {
      lotBody = [
        h("p", { class: "muted small", style: "margin:0" }, `Pick ${a.revealed}`),
        h("div", { class: "mystery" }, "?"),
        h("p", { class: "turn", style: "margin:0" },
          a.lot?.auto === "broke"
            ? `Next pick coming up… it goes to ${a.turnId === myId ? "you" : nameOf(a.turnId)} for free (out of tokens).`
            : a.lot?.auto === "alone"
              ? `Next pick coming up… it goes to ${a.turnId === myId ? "you" : nameOf(a.turnId)} for 1 (nobody else can bid).`
              : "Next pick coming up…"),
      ];
    } else if (lotItem) {
      const opening = a.turnType === "open";
      lotBody = [
        h("p", { class: "muted small", style: "margin:0" }, `Pick ${a.revealed}`),
        h("div", { class: `name ${popNow ? "pop" : ""}` }, lotItem.name),
        h("div", { class: "muted small" }, lotItem.blurb),
        opening
          ? h("div", { class: "bid", style: "font-size:20px;margin:14px 0 4px;color:var(--muted)" }, "No bids yet")
          : [
              h("div", { class: "bid" }, a.lot.highBid),
              h("div", { class: "muted small" }, `top bid by ${a.lot.highBidderId === myId ? "you" : nameOf(a.lot.highBidderId)}`),
            ],
        h("p", { class: `turn ${myTurn ? "you" : ""}`, style: "margin-top:10px" },
          opening
            ? myTurn ? "You open the bidding " : `${nameOf(a.turnId)} opens the bidding `
            : myTurn ? "Your turn: bid more or pass " : `${nameOf(a.turnId)} is deciding `,
          clockEl(a.turnEndsAt)),
      ];
    }

    const lotCard = h("div", { class: "card lot" },
      justSold && h("p", { class: "small", style: "color:var(--good);font-weight:700" },
        justSold.auto === "broke"
          ? `Auto-drafted: ${soldItem?.name} to ${justSold.by === myId ? "you" : nameOf(justSold.by)} for free`
          : `Sold: ${soldItem?.name} to ${justSold.by === myId ? "you" : nameOf(justSold.by)} for ${justSold.price}`),
      lotBody,
      isHost() && !myTurn && !revealing && h("button", { class: "small ghost", style: "margin-top:8px", onclick: () => send("host:skip") },
        a.turnType === "open" ? `Open for ${nameOf(a.turnId)} at 1` : `Pass for ${nameOf(a.turnId)}`)
    );

    const taken = S.board.filter((b) => b.ownerId);
    const boardCard = h("div", { class: "card stack" },
      h("div", { class: "row between" },
        h("h3", {}, `${a.hiddenLeft} picks still hidden`),
        aiTag(S.boardSource)
      ),
      h("p", { class: "muted small", style: "margin:0" }, "Picks come up one at a time in a random order, so you never know what's next."),
      taken.length > 0 && h("details", {},
        h("summary", { class: "muted small" }, `Sold so far (${taken.length})`),
        h("div", { class: "board", style: "margin-top:8px" },
          taken.map((it) => h("div", { class: "item taken" },
            h("div", { class: "grow" }, h("div", { class: "name" }, it.name), h("div", { class: "blurb" }, nameOf(it.ownerId))),
            h("span", { class: "price" }, it.price)))
        )
      )
    );

    const teamsCard = h("div", { class: "card stack" },
      h("h3", {}, "Squads"),
      h("div", { class: "teams" }, S.seats.map((sid) => teamCard(sid, { turn: sid === a.turnId })))
    );

    const logCard = h("div", { class: "card log" }, S.log.slice().reverse().map((l) => h("div", {}, l.text)));

    // Action dock
    let action = null;
    const setBid = (v) => { ui.bid = Math.max(minBid, Math.min(myMax, v)); render(); };
    const stepper = () =>
      h("div", { class: "stack" },
        h("div", { class: "stepper" },
          h("button", { disabled: ui.bid <= minBid, onclick: () => setBid(ui.bid - 1) }, "−"),
          h("div", { class: "val" }, ui.bid),
          h("button", { disabled: ui.bid >= myMax, onclick: () => setBid(ui.bid + 1) }, "+")
        ),
        h("div", { class: "row", style: "justify-content:center" },
          h("button", { class: "small ghost", disabled: ui.bid >= myMax, onclick: () => setBid(ui.bid + 5) }, "+5"),
          h("button", { class: "small ghost", disabled: ui.bid >= myMax, onclick: () => setBid(myMax) }, `All in (${myMax})`)
        )
      );
    if (drafting) {
      const slots = S.settings.roster - myTeam.picks.length;
      const status = h("p", { class: "center small muted", style: "margin:0" },
        slots > 0
          ? `You: ${myTeam.tokensLeft} tokens left · ${slots} ${slots === 1 ? "pick" : "picks"} to go`
          : `Your squad is full · ${myTeam.tokensLeft} tokens unspent`);
      if (myTurn && a.turnType === "open") {
        action = dock(status, stepper(),
          h("button", { class: "primary block", onclick: () => send("auction:bid", { amount: ui.bid }) }, `Open at ${ui.bid}`));
      } else if (myTurn && a.turnType === "bid") {
        action = dock(status, stepper(),
          h("div", { class: "row" },
            h("button", { class: "danger grow", onclick: () => send("auction:pass") }, "Pass"),
            h("button", { class: "primary grow", onclick: () => send("auction:bid", { amount: ui.bid }) }, `Bid ${ui.bid}`)
          ));
      } else {
        action = dock(status);
      }
    }

    return h("div", { class: "stack" },
      header(h("span", { class: "tag" }, `Round ${S.round}`)),
      h("p", { class: "muted small", style: "margin:0" }, S.settings.prompt, ` · ${S.settings.budget} tokens · ${S.settings.roster} picks`),
      lotCard,
      teamsCard,
      boardCard,
      logCard,
      action
    );
  }

  // ---------- showdown ----------
  function viewShowdown() {
    const myId = me().id;
    const pitched = S.pitches[myId];
    if (ui.pitchSavedFor !== S.round) {
      ui.pitchSavedFor = S.round;
      ui.pitch = "";
    }
    return h("div", { class: "stack" },
      header(h("span", { class: "tag" }, `Round ${S.round}`)),
      h("div", { class: "card hero" },
        h("h2", {}, "Showdown"),
        h("p", { class: "muted", style: "margin:0" },
          iDraft() ? "Here are the squads. Type a quick pitch for yours, then the Judge decides." : "Here are the squads. The Judge is about to decide.")
      ),
      h("div", { class: "teams" }, S.seats.map((sid) => teamCard(sid, { pitch: S.pitches[sid] }))),
      dock(
        iDraft() && h("div", { class: "row" },
          h("input", {
            type: "text", class: "grow", "data-key": "pitch", maxlength: S.limits.pitchLen,
            placeholder: pitched ? "Update your pitch" : "Why your squad wins (optional)", value: ui.pitch,
            oninput: (e) => (ui.pitch = e.target.value),
            onkeydown: (e) => e.key === "Enter" && ui.pitch.trim() && send("pitch:submit", { text: ui.pitch }),
          }),
          h("button", { onclick: () => (ui.pitch.trim() ? send("pitch:submit", { text: ui.pitch }) : toast("Type your pitch first.")) }, pitched ? "Update" : "Pitch")
        ),
        isHost()
          ? h("button", { class: "primary block", onclick: () => send("judge:call") },
              `Call the Judge (${Object.keys(S.pitches).length}/${S.seats.length} pitched)`)
          : h("p", { class: "center muted small", style: "margin:0" }, `${hostName()} calls the Judge when everyone's ready.`)
      )
    );
  }

  function viewJudging() {
    return h("div", { class: "stack" },
      header(),
      h("div", { class: "card center pad" }, h("div", { class: "spinner" }), h("h2", {}, "The Judge is deliberating…"), h("p", { class: "muted" }, "Prepare to be roasted.")),
      h("div", { class: "teams" }, S.seats.map((sid) => teamCard(sid, { pitch: S.pitches[sid] })))
    );
  }

  // ---------- results ----------
  // The image is drawn ahead of time, as soon as the results show. Phones (above all iPhone
  // Safari) only open the share sheet if it's called straight from the tap, with no waiting
  // first, so drawing it on tap made sharing fail on some phones.
  const imageCache = { key: null, file: null, url: null, pending: null };
  const imageKey = () => `${S.code}:${S.round}:${S.verdict?.winnerId}:${S.verdict?.headline}`;

  function prepareImage() {
    const key = imageKey();
    if (imageCache.key === key && (imageCache.file || imageCache.pending)) return imageCache.pending;
    imageCache.key = key;
    imageCache.file = null;
    if (imageCache.url) URL.revokeObjectURL(imageCache.url);
    imageCache.url = null;
    imageCache.pending = new Promise((resolve) => {
      try {
        const canvas = window.CapDraftImage.draw(S, location.host);
        canvas.toBlob((blob) => {
          if (imageCache.key !== key) return resolve(null);
          if (!blob) return resolve(null);
          imageCache.file = new File([blob], `capdraft-${S.code}-round${S.round}.png`, { type: "image/png" });
          imageCache.url = URL.createObjectURL(blob);
          resolve(imageCache.file);
        }, "image/png");
      } catch (e) {
        console.error(e);
        resolve(null);
      }
    });
    return imageCache.pending;
  }

  // In-app browsers (WhatsApp, Instagram, Facebook, Messenger, Snapchat, LINE, WeChat...) and
  // iPhones often ignore download links, so there we show the image to press and hold instead.
  const ua = navigator.userAgent || "";
  const isInApp = /FBAN|FBAV|FB_IAB|Instagram|Messenger|WhatsApp|Snapchat|Line\/|MicroMessenger|TikTok|; wv\)/i.test(ua);
  const isIOS = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

  function showImageSheet(file, url, note) {
    document.querySelector(".imgsheet")?.remove();
    const close = () => sheet.remove();
    const sheet = h("div", { class: "imgsheet", onclick: (e) => e.target === sheet && close() },
      h("div", { class: "imgsheet-box stack" },
        h("div", { class: "row between" },
          h("h3", { style: "margin:0" }, "Your results image"),
          h("button", { class: "small ghost", onclick: close }, "Close")
        ),
        h("p", { class: "small", style: "margin:0" }, note),
        h("img", { src: url, alt: "CapDraft results image" }),
        !isInApp && h("a", { class: "button block", href: url, download: file.name }, "Download image")
      )
    );
    document.body.append(sheet);
  }

  const holdNote = isInApp
    ? "Press and hold the image to save or share it. If that doesn't work, open this page in Safari or Chrome."
    : "Press and hold the image to save or share it.";

  function shareImage() {
    const file = imageCache.key === imageKey() ? imageCache.file : null;
    if (!file) {
      // Not drawn yet (very rare): draw it, then show it to press and hold.
      toast("Making the image…");
      prepareImage().then((f) => (f ? showImageSheet(f, imageCache.url, holdNote) : toast("Couldn't make the image on this device.")));
      return;
    }
    send("image:exported");
    let canShareFiles = false;
    try {
      canShareFiles = !!(navigator.canShare && navigator.canShare({ files: [file] }));
    } catch {}
    if (canShareFiles) {
      // Called straight from the tap, so the phone allows the share sheet.
      navigator
        .share({ files: [file], title: "CapDraft results", text: `CapDraft: ${S.settings.prompt}. Play at ${location.host}` })
        .catch((e) => {
          if (e && e.name === "AbortError") return; // they closed the share sheet
          showImageSheet(file, imageCache.url, holdNote);
        });
      return;
    }
    if (isInApp || isIOS) return showImageSheet(file, imageCache.url, holdNote);
    // Computers: download it, and show it too in case the browser blocks the download.
    const a = h("a", { href: imageCache.url, download: file.name });
    document.body.append(a);
    a.click();
    a.remove();
    showImageSheet(file, imageCache.url, "Downloaded. You can also right-click the image to copy it.");
  }

  function viewResults() {
    const v = S.verdict;
    prepareImage();
    const ranked = v.teams;
    return h("div", { class: "stack" },
      header(h("span", { class: "tag" }, `Round ${S.round}`)),
      h("div", { class: "card hero stack verdict" },
        h("div", { class: "row between" }, h("span", { class: "muted small" }, "The Judge has ruled"), aiTag(v.source)),
        h("h1", {}, `🏆 ${nameOf(v.winnerId)}`),
        h("h3", {}, v.headline),
        h("p", {}, v.rationale),
        v.source !== "ai" && h("p", { class: "muted small" }, "Stand-in judge: the AI isn't switched on yet, so this verdict is a placeholder.")
      ),
      ranked.map((r, i) =>
        h("div", { class: "card stack" },
          h("div", { class: "row between" },
            h("h3", {}, i === 0 ? "🏆 " : `#${i + 1} `, nameOf(r.playerId), r.playerId === me().id ? " (you)" : ""),
            h("span", { class: "score", style: "font-size:24px;font-weight:900;color:var(--accent)" }, `${r.score}/10`)
          ),
          r.take && h("p", { style: "margin:0" }, r.take),
          r.roast && h("p", { class: "roast muted", style: "margin:0" }, r.roast),
          S.teams[r.playerId] && h("p", { class: "small muted", style: "margin:0" },
            S.teams[r.playerId].picks.map((iid) => { const it = S.board.find((b) => b.id === iid); return `${it.name} (${it.price})`; }).join(" · "))
        )
      ),
      h("p", { class: "muted small center" },
        "Round wins: ", S.players.filter((p) => !p.spectator).map((p) => `${p.name} ${p.wins}`).join(" · ")),
      dock(
        h("div", { class: "row" },
          h("button", { class: isHost() ? "grow" : "primary grow", onclick: shareImage }, "Share results image"),
          isHost() && h("button", { class: "primary grow", onclick: () => send("round:again") }, "Play another round")
        ),
        !isHost() && h("p", { class: "center muted small", style: "margin:0" }, `${hostName()} can start another round.`)
      )
    );
  }

  render();
})();
