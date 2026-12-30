// CapDraft server: serves the web app and keeps every room in sync over Socket.IO.
import express from "express";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Server } from "socket.io";
import { Room } from "./game.js";
import { standinBoard, standinSwap, standinVerdict } from "./standin.js";
import { aiBoard, aiSwap, aiVerdict, aiEnabled, aiInfo, ROOM_LIMIT } from "./ai.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);

const app = express();
const server = http.createServer(app);
const io = new Server(server, { pingInterval: 10000, pingTimeout: 8000 });

const rooms = new Map();
const stats = {
  startedAt: new Date().toISOString(),
  roomsCreated: 0,
  roundsStarted: 0,
  roundsCompleted: 0,
  roomsWith2PlusRounds: 0,
  imagesExported: 0,
  aiBoards: 0,
  aiVerdicts: 0,
  standinBoards: 0,
  standinVerdicts: 0,
  aiErrors: 0,
};
const logEvent = (event, data = {}) =>
  console.log(JSON.stringify({ t: new Date().toISOString(), event, ...data }));

// ---------- http ----------
app.use(express.static(path.join(here, "..", "public"), { index: false }));
const indexFile = path.join(here, "..", "public", "index.html");
app.get("/", (req, res) => res.sendFile(indexFile));
app.get("/r/:code", (req, res) => res.sendFile(indexFile));
app.get("/healthz", (req, res) => res.json({ ok: true }));
app.get("/api/stats", (req, res) =>
  res.json({ ...stats, liveRooms: rooms.size, ai: aiEnabled() ? aiInfo() : "stand-in (no API key)" })
);

// ---------- rooms ----------
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ"; // no I or O
function newCode() {
  for (let tries = 0; tries < 1000; tries++) {
    let c = "";
    for (let i = 0; i < 4; i++) c += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
    if (!rooms.has(c)) return c;
  }
  throw new Error("no room codes left");
}

const timers = new Map(); // code -> timeout

function broadcast(room) {
  for (const [sid, s] of io.of("/").sockets) {
    if (s.data.code === room.code) s.emit("state", room.view(s.data.playerId));
  }
  scheduleTimer(room);
}

function scheduleTimer(room) {
  clearTimeout(timers.get(room.code));
  timers.delete(room.code);
  const a = room.auction;
  if (room.phase !== "auction" || !a?.turnEndsAt) return;
  const seq = a.turnSeq;
  const wait = Math.max(0, a.turnEndsAt - Date.now()) + 300;
  timers.set(
    room.code,
    setTimeout(() => {
      if (room.phase === "auction" && room.auction.turnSeq === seq) {
        room.autoAct();
        afterAuctionMove(room);
      }
    }, wait)
  );
}

function afterAuctionMove(room) {
  broadcast(room);
}

function toast(socket, message) {
  socket.emit("toast", message);
}

function getCtx(socket) {
  const room = rooms.get(socket.data.code);
  if (!room) return {};
  const player = room.players.get(socket.data.playerId);
  return { room, player };
}

// Run an AI task with a stand-in fallback so the game never gets stuck.
async function withAI(room, kind, aiFn, standinFn) {
  if (aiEnabled() && room.aiCalls < ROOM_LIMIT) {
    room.aiCalls += 1;
    try {
      return { value: await aiFn(), source: "ai" };
    } catch (err) {
      stats.aiErrors += 1;
      logEvent("ai_error", { room: room.code, kind, error: String(err?.message || err) });
    }
  }
  return { value: standinFn(), source: "standin" };
}

io.on("connection", (socket) => {
  const handle = (event, fn) =>
    socket.on(event, async (payload = {}, ack) => {
      try {
        await fn(payload || {});
      } catch (err) {
        logEvent("handler_error", { event, error: String(err?.stack || err) });
        toast(socket, "Something went wrong. Try again.");
      }
      if (typeof ack === "function") ack();
    });

  handle("room:create", ({ name }) => {
    const code = newCode();
    const room = new Room(code);
    const r = room.addPerson(name, false);
    if (r.error) return toast(socket, r.error);
    rooms.set(code, room);
    stats.roomsCreated += 1;
    logEvent("room_created", { room: code });
    attach(socket, room, r.player);
  });

  handle("room:join", ({ code, name, token, spectator }) => {
    const room = rooms.get(String(code || "").toUpperCase());
    if (!room) return socket.emit("room:missing");
    // Coming back on the same device: reclaim the seat.
    if (token) {
      const existing = [...room.players.values()].find((p) => p.token === token);
      if (existing) return attach(socket, room, existing);
    }
    if (!name) return socket.emit("room:needName", { code: room.code });
    const r = room.addPerson(name, spectator);
    if (r.error) return toast(socket, r.error);
    logEvent("player_joined", { room: room.code, spectator: !!spectator, people: room.players.size });
    attach(socket, room, r.player);
  });

  function attach(sock, room, player) {
    // Only one live socket per player: drop an older tab.
    for (const [, s] of io.of("/").sockets) {
      if (s !== sock && s.data.playerId === player.id) {
        s.data.code = null;
        s.emit("room:replaced");
      }
    }
    sock.data.code = room.code;
    sock.data.playerId = player.id;
    player.connected = true;
    room.reassignHostIfNeeded();
    sock.emit("joined", { code: room.code, playerId: player.id, token: player.token });
    broadcast(room);
  }

  handle("settings:update", (s) => {
    const { room, player } = getCtx(socket);
    if (!room) return;
    const r = room.updateSettings(player.id, s);
    if (r.error) return toast(socket, r.error);
    broadcast(room);
  });

  handle("board:generate", async () => {
    const { room, player } = getCtx(socket);
    if (!room) return;
    if (!room.isHost(player.id)) return toast(socket, "Only the host can build the board.");
    if (room.phase !== "lobby") return toast(socket, "You can only rebuild the board between rounds.");
    if (room.busy) return;
    const prompt = room.settings.prompt;
    const count = room.boardSizeToGenerate();
    room.busy = "board";
    broadcast(room);
    const { value, source } = await withAI(
      room,
      "board",
      () => aiBoard(prompt, count),
      () => standinBoard(prompt, count)
    );
    room.busy = null;
    if (room.phase === "lobby") room.setBoard(value, source, prompt);
    stats[source === "ai" ? "aiBoards" : "standinBoards"] += 1;
    logEvent("board_built", { room: room.code, source, count: value.length });
    broadcast(room);
  });

  handle("board:swap", async ({ itemId }) => {
    const { room, player } = getCtx(socket);
    if (!room || !room.isHost(player.id) || room.phase !== "lobby" || room.busy) return;
    const item = room.board.find((b) => b.id === itemId);
    if (!item) return;
    const names = room.board.map((b) => b.name);
    const prompt = room.boardPrompt || room.settings.prompt;
    room.busy = "swap";
    broadcast(room);
    const { value } = await withAI(
      room,
      "swap",
      () => aiSwap(prompt, names),
      () => standinSwap(prompt, names)
    );
    room.busy = null;
    room.replaceItem(itemId, value);
    broadcast(room);
  });

  handle("game:start", () => {
    const { room, player } = getCtx(socket);
    if (!room) return;
    const r = room.startRound(player.id);
    if (r.error) return toast(socket, r.error);
    stats.roundsStarted += 1;
    logEvent("round_started", { room: room.code, round: room.round, players: room.seats.length });
    broadcast(room);
  });

  handle("auction:nominate", ({ itemId, bid }) => {
    const { room, player } = getCtx(socket);
    if (!room) return;
    const r = room.nominate(player.id, itemId, bid);
    if (r.error) return toast(socket, r.error);
    afterAuctionMove(room);
  });

  handle("auction:bid", ({ amount }) => {
    const { room, player } = getCtx(socket);
    if (!room) return;
    const r = room.bid(player.id, amount);
    if (r.error) return toast(socket, r.error);
    afterAuctionMove(room);
  });

  handle("auction:pass", () => {
    const { room, player } = getCtx(socket);
    if (!room) return;
    const r = room.pass(player.id);
    if (r.error) return toast(socket, r.error);
    afterAuctionMove(room);
  });

  handle("host:skip", () => {
    const { room, player } = getCtx(socket);
    if (!room || !room.isHost(player.id) || room.phase !== "auction") return;
    room.autoAct();
    afterAuctionMove(room);
  });

  handle("pitch:submit", ({ text }) => {
    const { room, player } = getCtx(socket);
    if (!room) return;
    const r = room.submitPitch(player.id, text);
    if (r.error) return toast(socket, r.error);
    broadcast(room);
  });

  handle("judge:call", async () => {
    const { room, player } = getCtx(socket);
    if (!room) return;
    if (!room.isHost(player.id)) return toast(socket, "Only the host can call the Judge.");
    if (room.phase !== "showdown") return;
    room.phase = "judging";
    broadcast(room);
    const teams = room.teamsForJudge();
    const { value, source } = await withAI(
      room,
      "judge",
      () => aiVerdict(room.settings.prompt, room.settings.budget, teams),
      () => standinVerdict(room.settings.prompt, teams)
    );
    room.setVerdict(value, source);
    stats.roundsCompleted += 1;
    stats[source === "ai" ? "aiVerdicts" : "standinVerdicts"] += 1;
    if (room.roundsCompleted === 2) stats.roomsWith2PlusRounds += 1;
    logEvent("round_completed", { room: room.code, round: room.round, source });
    broadcast(room);
  });

  handle("round:again", () => {
    const { room, player } = getCtx(socket);
    if (!room) return;
    const r = room.backToLobby(player.id);
    if (r.error) return toast(socket, r.error);
    broadcast(room);
  });

  handle("image:exported", () => {
    const { room } = getCtx(socket);
    if (!room) return;
    stats.imagesExported += 1;
    logEvent("image_exported", { room: room.code, round: room.round });
  });

  socket.on("disconnect", () => {
    const { room, player } = getCtx(socket);
    if (!room || !player) return;
    const stillHere = [...io.of("/").sockets.values()].some(
      (s) => s !== socket && s.data.playerId === player.id && s.data.code === room.code
    );
    if (stillHere) return;
    player.connected = false;
    // Give the host a moment to come back before handing the crown over.
    setTimeout(() => {
      if (!player.connected && room.reassignHostIfNeeded()) broadcast(room);
    }, 15000);
    broadcast(room);
  });
});

// Drop rooms nobody has touched for 6 hours.
setInterval(() => {
  const cutoff = Date.now() - 6 * 3600 * 1000;
  for (const [code, room] of rooms) {
    if (room.lastActive < cutoff) {
      clearTimeout(timers.get(code));
      timers.delete(code);
      rooms.delete(code);
    }
  }
}, 10 * 60 * 1000).unref();

server.listen(PORT, () => {
  logEvent("server_started", {
    port: PORT,
    ai: aiEnabled() ? aiInfo() : "stand-in (set ANTHROPIC_API_KEY to switch on the AI)",
  });
});
