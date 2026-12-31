// End-to-end check: starts the server, joins 3 phones, plays 2 full rounds with random bids.
// Run: npm test
import { spawn } from "node:child_process";
import { io } from "socket.io-client";

const PORT = 3999;
const URL = `http://localhost:${PORT}`;
const env = { ...process.env, PORT: String(PORT), ANTHROPIC_API_KEY: "", REVEAL_MS: "30" };
const srv = spawn(process.execPath, ["server/index.js"], { env, stdio: ["ignore", "pipe", "inherit"] });
let serverLog = "";
srv.stdout.on("data", (d) => (serverLog += d));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (msg) => {
  console.error("FAIL:", msg);
  srv.kill();
  process.exit(1);
};

function phone(label) {
  const s = io(URL, { transports: ["websocket"], forceNew: true });
  const p = { label, s, state: null, joined: null, toasts: [] };
  s.on("state", (st) => (p.state = st));
  s.on("joined", (j) => (p.joined = j));
  s.on("toast", (t) => p.toasts.push(t));
  return p;
}
const until = async (fn, what, ms = 5000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (fn()) return;
    await sleep(20);
  }
  fail(`timed out waiting for ${what}`);
};

async function playRound(phones, host, round) {
  host.s.emit("board:generate");
  await until(() => host.state.board.length >= 15 && !host.state.busy, "board");
  host.s.emit("game:start");
  await until(() => phones.every((p) => p.state.phase === "auction" && p.state.round === round), "auction start");

  let moves = 0;
  while (host.state.phase === "auction") {
    const st = host.state;
    const a = st.auction;
    const actor = phones.find((p) => p.joined.playerId === a.turnId);
    const before = a.seq;
    const max = st.maxBids[actor.joined.playerId];
    if (a.turnType === "reveal") {
      // Nobody can see the pick during the drumroll.
      if (st.board.some((b) => !b.hidden && !b.ownerId)) fail("pick visible during reveal");
    } else if (a.turnType === "open") {
      if (!st.board.find((b) => b.id === a.lot.itemId)?.name) fail("opened pick not shown");
      actor.s.emit("auction:bid", { amount: Math.min(max, 1 + Math.floor(Math.random() * 4)) });
    } else {
      if (Math.random() < 0.5 && max > a.lot.highBid) actor.s.emit("auction:bid", { amount: a.lot.highBid + 1 + Math.floor(Math.random() * 2 * (max > a.lot.highBid + 1)) });
      else actor.s.emit("auction:pass");
    }
    await until(() => host.state.auction?.seq !== before || host.state.phase !== "auction", "move to apply");
    if (++moves > 500) fail("auction never ended");
  }
  await until(() => phones.every((p) => p.state.phase === "showdown"), "showdown on every phone");

  // Every phone sees the same teams, rosters are full, budgets respected.
  const st = host.state;
  for (const p of phones) {
    if (JSON.stringify(p.state.teams) !== JSON.stringify(st.teams)) fail(`${p.label} sees different teams`);
  }
  for (const sid of st.seats) {
    const t = st.teams[sid];
    const spent = t.picks.reduce((s, iid) => s + st.board.find((b) => b.id === iid).price, 0);
    if (t.picks.length > st.settings.roster) fail("roster overfull");
    if (t.picks.length < st.settings.roster) fail("draft ended with an empty slot (out-of-token players should be auto-drafted)");
    if (spent + t.tokensLeft !== st.settings.budget || t.tokensLeft < 0) fail("budget maths wrong");
  }
  console.log(`round ${round}: ${moves} moves, teams`, st.seats.map((s) => `${st.players.find((p) => p.id === s).name}=${st.teams[s].tokensLeft} left`).join(", "));

  phones[1].s.emit("pitch:submit", { text: "My squad is unbeatable, look at those bargains." });
  await until(() => Object.keys(host.state.pitches).length === 1, "pitch");
  host.s.emit("judge:call");
  await until(() => phones.every((p) => p.state.phase === "results"), "results");
  const v = host.state.verdict;
  if (!v?.winnerId || v.teams.length !== st.seats.length) fail("bad verdict");
  console.log(`round ${round} verdict (${v.source}):`, v.headline);
}

try {
  await until(() => serverLog.includes("server_started"), "server");
  const host = phone("host");
  const p2 = phone("p2");
  const p3 = phone("p3");
  const watcher = phone("watcher");

  host.s.emit("room:create", { name: "Rayan" });
  await until(() => host.joined, "room create");
  const code = host.joined.code;
  console.log("room", code);

  p2.s.emit("room:join", { code, name: "Rabib" });
  p3.s.emit("room:join", { code, name: "Sam" });
  watcher.s.emit("room:join", { code, name: "TV", spectator: true });
  await until(() => host.state?.players.length === 4, "joins");

  // Duplicate names are refused.
  const dup = phone("dup");
  dup.s.emit("room:join", { code, name: "rabib" });
  await until(() => dup.toasts.length, "duplicate name toast");
  dup.s.close();

  // Non-host can't start.
  p2.s.emit("game:start");
  await until(() => p2.toasts.length, "non-host refused");

  host.s.emit("settings:update", { prompt: "Toronto patio crawl", budget: 15, roster: 4, timer: 0 });
  await until(() => host.state.settings.budget === 15, "settings");

  const phones = [host, p2, p3];
  await playRound(phones, host, 1);

  // Reconnect: p3 drops and comes back with its token, keeps its seat.
  const token = p3.joined.token;
  const oldId = p3.joined.playerId;
  p3.s.close();
  await until(() => host.state.players.find((p) => p.id === oldId)?.connected === false, "disconnect seen");
  const p3b = phone("p3b");
  p3b.s.emit("room:join", { code, token });
  await until(() => p3b.joined?.playerId === oldId, "reconnect same seat");
  phones[2] = p3b;

  host.s.emit("round:again");
  await until(() => host.state.phase === "lobby", "lobby again");
  await playRound(phones, host, 2);

  if (watcher.state.phase !== "results") fail("spectator out of sync");
  const stats = await (await fetch(`${URL}/api/stats`)).json();
  if (stats.roundsCompleted !== 2 || stats.roomsWith2PlusRounds !== 1) fail("stats wrong " + JSON.stringify(stats));
  console.log("PASS: rooms, sync, bidding, reconnect, judge, 2 rounds");
  srv.kill();
  process.exit(0);
} catch (e) {
  fail(e.stack);
}
