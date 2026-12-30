// Quick rule checks: timer auto-moves, budget reserve, last player picks alone.
import assert from "node:assert/strict";
import { Room } from "../server/game.js";
const r = new Room("TEST");
const a = r.addPerson("A").player, b = r.addPerson("B").player;
r.updateSettings(a.id, { budget: 15, roster: 3, timer: 30 });
r.setBoard(Array.from({ length: 8 }, (_, i) => ({ name: "P" + i, blurb: "" })), "standin", r.settings.prompt);
assert.equal(r.startRound(a.id).error, undefined);
assert.equal(r.auction.turnType, "nominate");
assert.equal(r.maxBid(a.id), 13); // keeps 1 token for each of the 2 other slots
assert.ok(r.nominate(a.id, r.board[0].id, 14).error); // over the reserve
r.autoAct(); // A timed out: first pick goes up at 1
assert.equal(r.auction.turnType, "bid");
assert.equal(r.auction.turnId, b.id);
r.autoAct(); // B timed out: pass, A wins at 1
assert.equal(r.teams[a.id].picks.length, 1);
assert.equal(r.teams[a.id].tokensLeft, 14);
assert.equal(r.auction.turnId, b.id); // B nominates next
// B spends big, then A fills up, then B picks alone.
r.nominate(b.id, r.openItems()[0].id, 13); r.pass(a.id);
assert.equal(r.maxBid(b.id), 1);
r.nominate(a.id, r.openItems()[0].id, 1); r.pass(b.id);
r.nominate(b.id, r.openItems()[0].id, 1); // A outbids
r.bid(a.id, 2); // B can't top 2 with 1 max -> A wins
assert.equal(r.teams[a.id].picks.length, 3);
// Only B needs picks now: B nominates and wins straight away.
r.nominate(b.id, r.openItems()[0].id, 1);
assert.equal(r.teams[b.id].picks.length, 2);
r.nominate(b.id, r.openItems()[0].id, 1);
assert.equal(r.phase, "showdown");
assert.equal(r.teams[b.id].tokensLeft, 0);
console.log("PASS: rules");
