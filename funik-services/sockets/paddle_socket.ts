import { Server, Socket } from "socket.io";
import { paddleManager, isPaddleMode, POINTS_TO_WIN, type PaddleRoom } from "./gameManager/paddle_manager.js";
import { createAiPlayer } from "./gameManager/room_player.js";
import { recordMatch } from "../services/match_service.js";
import { AI_OPPONENT_NAME, sendTaunt } from "../ai/taunts.js";
import type { AuthUser } from "../auth/jwt.js";

const isValidRoomId = (roomId: unknown): roomId is string =>
  typeof roomId === "string" && roomId.trim().length > 0 && roomId.length <= 64;

// Socket.IO rooms are shared across games, so namespace them.
const channel = (roomId: string) => `paddle:${roomId}`;

/** Physics always advances in fixed 1/60 s steps, however often the timer actually fires. */
const STEP_MS = 1000 / 60;
/** Clients get ~30 frames a second and smooth the rest. */
const BROADCAST_MS = 1000 / 30;
/** Timer interval; Windows rounds short timers up to ~15.6 ms, which the fixed step absorbs. */
const TIMER_MS = 8;

const round = (n: number) => Math.round(n * 10000) / 10000;

/** Room info that only changes on joins, leaves and phase changes. */
const roomInfo = (room: PaddleRoom) => ({
  players: room.players.map((p) => ({ id: p.id, username: p.username, userId: p.userId, isAi: p.isAi })),
  mode: room.mode,
  ranked: room.ranked,
  pointsToWin: POINTS_TO_WIN,
});

/** The fast-changing part, sent ~30 times a second. */
const frame = (room: PaddleRoom, now: number) => ({
  phase: room.phase,
  ball: [round(room.court.ball.x), round(room.court.ball.y), round(room.court.ball.vx), round(room.court.ball.vy)],
  paddles: room.court.paddles.map(round),
  scores: room.scores,
  timeLeftMs: Math.round(room.timeLeftMs),
  goldenPoint: room.goldenPoint,
  countdownMs: room.phase === "countdown" ? Math.max(0, room.countdownEndsAt - now) : 0,
  serving: room.serveAt !== null,
  winner: room.winner,
});

const sendRoom = (io: Server, roomId: string) => {
  const room = paddleManager.getRoom(roomId);
  if (!room) return;
  io.to(channel(roomId)).emit("paddle_room", roomInfo(room));
  io.to(channel(roomId)).emit("paddle_frame", frame(room, Date.now()));
};

const onFinished = (io: Server, roomId: string, room: PaddleRoom) => {
  const winner = room.players[room.winner!];
  console.log(`[Paddle][${roomId}] Winner:`, winner?.username ?? "guest", room.scores);

  if (room.ranked) {
    recordMatch({
      game: "paddle_clash",
      mode: room.mode,
      players: room.players.map((p) => ({ userId: p.userId!, username: p.username! })),
      winnerIndex: room.winner,
    }).catch((err) => console.error("[Paddle] Failed to record match:", err));
  }

  const aiIndex = room.players.findIndex((p) => p.isAi);
  if (aiIndex !== -1) {
    const score = `${room.scores[aiIndex as 0 | 1]}-${room.scores[(1 - aiIndex) as 0 | 1]}`;
    const aiWon = room.winner === aiIndex;
    sendTaunt(io, channel(roomId), roomId, aiWon ? "ai_won" : "ai_lost",
      `Paddle game: you just ${aiWon ? "won" : "lost"} the match ${score}.`);
  }
};

// One shared game loop for every active room; it stops itself when nothing is being played.
let loop: NodeJS.Timeout | null = null;
let lastTick = 0;
let accumulator = 0;
let lastBroadcast = 0;

const ensureLoop = (io: Server) => {
  if (loop) return;
  lastTick = Date.now();
  accumulator = 0;
  loop = setInterval(() => {
    const now = Date.now();
    // Cap the catch-up so a stalled event loop doesn't fast-forward the game.
    accumulator = Math.min(accumulator + (now - lastTick), 250);
    lastTick = now;
    // Scheduled against a running clock so coarse timers still average ~30 frames a second.
    const broadcastDue = now - lastBroadcast >= BROADCAST_MS;
    if (broadcastDue) lastBroadcast = Math.max(lastBroadcast + BROADCAST_MS, now - BROADCAST_MS);

    const active = paddleManager.activeRoomIds();
    let steps = 0;
    for (; accumulator >= STEP_MS; accumulator -= STEP_MS) steps++;

    for (const roomId of active) {
      const before = paddleManager.getRoom(roomId)!.phase;
      let finished = false;
      for (let i = 0; i < steps && !finished; i++) finished = paddleManager.tick(roomId, STEP_MS / 1000, now).finished;
      const room = paddleManager.getRoom(roomId)!;
      if (finished || room.phase !== before) sendRoom(io, roomId);
      else if (broadcastDue) io.to(channel(roomId)).volatile.emit("paddle_frame", frame(room, now));
      if (finished) onFinished(io, roomId, room);
    }
    if (active.length === 0 && loop) {
      clearInterval(loop);
      loop = null;
    }
  }, TIMER_MS);
};

export default function paddleSocket(io: Server, socket: Socket) {
  socket.on("paddle_join", (roomId: unknown, mode: unknown, opponent: unknown) => {
    if (!isValidRoomId(roomId)) return;

    // "Play vs AI" only applies when creating a room; an existing room keeps its players.
    const vsAi = opponent === "ai" && !paddleManager.getRoom(roomId);
    const user: AuthUser | null = socket.data.user ?? null;
    const room = paddleManager.joinRoom(
      roomId,
      { id: socket.id, userId: user?.id ?? null, username: user?.username ?? null, isAi: false },
      isPaddleMode(mode) ? mode : "score"
    );
    if (!room) {
      socket.emit("paddle_room_full", roomId);
      return;
    }
    if (vsAi) paddleManager.joinRoom(roomId, createAiPlayer(roomId, AI_OPPONENT_NAME), room.mode);

    socket.join(channel(roomId));
    console.log(`[Paddle][${roomId}] Players:`, room.players.map((p) => p.username ?? `guest:${p.id}`));
    sendRoom(io, roomId);
    ensureLoop(io);
  });

  socket.on("paddle_move", (roomId: unknown, x: unknown) => {
    if (!isValidRoomId(roomId)) return;
    paddleManager.movePaddle(roomId, socket.id, x);
  });

  socket.on("paddle_rematch", (roomId: unknown) => {
    if (!isValidRoomId(roomId) || !paddleManager.rematch(roomId, socket.id)) return;
    sendRoom(io, roomId);
    ensureLoop(io);
  });

  socket.on("paddle_leave", (roomId: unknown) => {
    if (!isValidRoomId(roomId)) return;
    socket.leave(channel(roomId));
    if (paddleManager.leaveRoom(roomId, socket.id)) sendRoom(io, roomId);
  });

  socket.on("disconnect", () => {
    paddleManager.removePlayer(socket.id).forEach((roomId) => sendRoom(io, roomId));
  });
}
