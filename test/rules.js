// Rule checks: hidden picks revealed one at a time, opener must open, bids up to all tokens left,
// timers, auto-drafting players who are out of tokens, and a lone bidder getting picks for 1.
process.env.REVEAL_MS = "10";
const assert = (await import("node:assert/strict")).default;
const { Room } = await import("../server/game.js");

const r = new Room("TEST");
const a = r.addPerson("A").player, b = r.addPerson("B").player;
r.updateSettings(a.id, { budget: 15, roster: 3, timer: 30 });
r.setBoard(Array.from({ length: 8 }, (_, i) => ({ name: "P" + i, blurb: "" })), "standin", r.settings.prompt);

// Lobby: only the host can peek at the board, and only in A to Z order.
assert.ok(r.view(a.id).board.every((x) => x.name));
assert.ok(r.view(b.id).board.every((x) => x.hidden && !x.name && !x.id));

assert.equal(r.startRound(a.id).error, undefined);
assert.equal(r.auction.turnType, "reveal");
assert.equal(r.auction.turnId, a.id);
// During the drumroll nobody sees the pick, and no picks are visible at all.
assert.ok(r.view(a.id).board.every((x) => x.hidden));
assert.ok(r.bid(a.id, 3).error); // can't bid before the reveal ends
r.autoAct(); // drumroll ends
assert.equal(r.auction.turnType, "open");
const shown = r.view(b.id).board.filter((x) => !x.hidden);
assert.equal(shown.length, 1);
assert.equal(shown[0].id, r.auction.lot.itemId);

assert.ok(r.pass(a.id).error); // the opener can't pass
assert.equal(r.maxBid(a.id), 15); // no reserve: every token is biddable
assert.ok(r.bid(a.id, 16).error);
r.autoAct(); // A timed out: opens at 1
assert.equal(r.auction.turnType, "bid");
assert.equal(r.auction.turnId, b.id);
r.autoAct(); // B timed out: pass, A wins at 1
assert.equal(r.teams[a.id].picks.length, 1);
assert.equal(r.teams[a.id].tokensLeft, 14);

// B opens the next pick (openers rotate) and goes all-in.
assert.equal(r.auction.turnId, b.id);
r.autoAct();
r.bid(b.id, 15);
assert.equal(r.teams[b.id].tokensLeft, 0);
assert.equal(r.teams[b.id].picks.length, 1);
// B is out of tokens with 2 empty slots, so the next two picks are auto-drafted to B for free,
// with no bidding and nobody waiting on B.
for (let k = 0; k < 2; k++) {
  assert.equal(r.auction.turnType, "reveal");
  assert.equal(r.auction.turnId, b.id);
  assert.equal(r.auction.lot.auto, "broke");
  r.autoAct(); // drumroll ends: straight to B
  assert.equal(r.auction.lastAward.by, b.id);
  assert.equal(r.auction.lastAward.price, 0);
}
assert.equal(r.teams[b.id].picks.length, 3);
assert.equal(r.teams[b.id].tokensLeft, 0);
// Now A is the only one who can still bid, so A gets each remaining pick for 1, no tapping needed.
for (let k = 0; k < 2; k++) {
  assert.equal(r.auction.turnType, "reveal");
  assert.equal(r.auction.lot.auto, "alone");
  r.autoAct();
  assert.equal(r.auction?.lastAward?.price ?? 1, 1);
}
assert.equal(r.teams[a.id].picks.length, 3);
assert.equal(r.teams[a.id].tokensLeft, 12);
assert.equal(r.phase, "showdown");
// After the draft, revealed picks are shown; picks that never came up stay on the board unowned.
assert.equal(r.view(b.id).board.filter((x) => x.ownerId).length, 6);

// Each new game starts with the next player, cycling through everyone.
{
  const g = new Room("ROTA");
  const ps = ["P1", "P2", "P3"].map((n, i) => {
    const p = g.addPerson(n).player;
    p.joinedAt = 1000 + i; // fixed join order
    return p;
  });
  g.updateSettings(ps[0].id, { roster: 3 });
  const starters = [];
  for (let game = 0; game < 4; game++) {
    g.setBoard(Array.from({ length: 12 }, (_, i) => ({ name: "Q" + i, blurb: "" })), "standin", g.settings.prompt);
    g.startRound(ps[0].id);
    starters.push(g.name(g.seats[0]));
    g.phase = "lobby"; // skip playing the round
  }
  assert.deepEqual(starters, ["P1", "P2", "P3", "P1"]);
  // If the next starter leaves, the one after them starts instead.
  g.players.delete(ps[1].id);
  g.setBoard(Array.from({ length: 12 }, (_, i) => ({ name: "Q" + i, blurb: "" })), "standin", g.settings.prompt);
  g.startRound(ps[0].id);
  assert.equal(g.name(g.seats[0]), "P3");
}
// The host can't see the reveal order ahead of time: their peek is sorted A to Z, no order is
// stored when the round starts, each pick is drawn only when it comes up, and nothing a
// player is sent names a pick before its reveal.
{
  const names = ["Zion", "alpha", "Mango", "beta", "Kiwi", "delta", "Yak", "Echo", "Lime", "Fig"];
  const firstPicks = new Set();
  for (let game = 0; game < 40; game++) {
    const g = new Room("PEEK");
    const h = g.addPerson("Host").player, o = g.addPerson("Other").player;
    g.updateSettings(h.id, { roster: 3 });
    g.setBoard(names.map((n) => ({ name: n, blurb: "" })), "standin", g.settings.prompt);
    const peek = g.view(h.id).board.map((x) => x.name);
    assert.deepEqual(peek, [...names].sort((x, y) => x.localeCompare(y, undefined, { sensitivity: "base" })));
    g.startRound(h.id);
    assert.equal(g.auction.queue, undefined); // no reveal order decided up front
    assert.equal(g.unrevealed().length, names.length - 1); // only the first pick has been drawn
    // During the drumroll, neither player is sent any pick name or id.
    for (const pid of [h.id, o.id]) {
      const sent = JSON.stringify(g.view(pid));
      for (const it of g.board) {
        assert.ok(!sent.includes(`"${it.name}"`), `${it.name} leaked before its reveal`);
        assert.ok(!sent.includes(it.id) || it.id === g.auction.lot.itemId, "hidden pick id leaked");
      }
    }
    g.autoAct(); // reveal
    const lotName = g.board.find((x) => x.id === g.auction.lot.itemId).name;
    firstPicks.add(lotName);
    const sent = JSON.stringify(g.view(h.id));
    for (const it of g.board) if (it.name !== lotName) assert.ok(!sent.includes(`"${it.name}"`), `${it.name} leaked`);
  }
  assert.ok(firstPicks.size > 3, "the first pick should vary from game to game");
}
console.log("PASS: rules");
