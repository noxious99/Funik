import { COURT_HEIGHT, createCourt, serve, setTarget, step, type Court } from "../../utils/paddle_physics.js";
import { isRanked, type RoomPlayer } from "./room_player.js";

const MAX_PLAYERS = 2;
export const POINTS_TO_WIN = 7;
export const MATCH_DURATION_MS = 2 * 60_000;
const COUNTDOWN_MS = 3000;
/** Pause after a point before the next serve. */
const SERVE_DELAY_MS = 1000;

export const PADDLE_MODES = ["score", "time"] as const;
export type PaddleMode = typeof PADDLE_MODES[number];
export const isPaddleMode = (value: unknown): value is PaddleMode => PADDLE_MODES.includes(value as PaddleMode);

export type PaddlePhase = "waiting" | "countdown" | "playing" | "finished";

export type PaddleRoom = {
  players: RoomPlayer[];
  ranked: boolean;
  mode: PaddleMode;
  phase: PaddlePhase;
  court: Court;
  scores: [number, number];
  /** Time-based mode: remaining match time. */
  timeLeftMs: number;
  /** Time ran out on a tie: the next point wins. */
  goldenPoint: boolean;
  countdownEndsAt: number;
  /** While set, the ball waits in the centre until this time. */
  serveAt: number | null;
  serveTowards: number;
  winner: number | null;
  /** Rematches alternate who receives the first serve. */
  firstServe: number;
};

class PaddleGameManager {
  private rooms: Record<string, PaddleRoom> = {};

  private startCountdown(room: PaddleRoom, now: number) {
    room.phase = "countdown";
    room.countdownEndsAt = now + COUNTDOWN_MS;
    room.court = createCourt();
    room.scores = [0, 0];
    room.timeLeftMs = MATCH_DURATION_MS;
    room.goldenPoint = false;
    room.winner = null;
    room.serveAt = null;
    room.serveTowards = room.firstServe;
  }

  /** Returns the room, or null if it's already full. `mode` only applies to a new room. */
  joinRoom(roomId: string, player: RoomPlayer, mode: PaddleMode, now = Date.now()): PaddleRoom | null {
    const room = this.rooms[roomId] ??= {
      players: [],
      ranked: false,
      mode,
      phase: "waiting",
      court: createCourt(),
      scores: [0, 0],
      timeLeftMs: MATCH_DURATION_MS,
      goldenPoint: false,
      countdownEndsAt: 0,
      serveAt: null,
      serveTowards: 0,
      winner: null,
      firstServe: 0,
    };
    if (room.players.some((p) => p.id === player.id)) return room;
    if (room.players.length >= MAX_PLAYERS) return null;

    room.players.push(player);
    room.ranked = isRanked(room.players);
    if (room.players.length === MAX_PLAYERS) this.startCountdown(room, now);
    return room;
  }

  /** `x` is 0..1 in the player's own (rotated) view; player 1 sees the court upside down. */
  movePaddle(roomId: string, playerId: string, x: unknown) {
    const room = this.rooms[roomId];
    const index = room?.players.findIndex((p) => p.id === playerId) ?? -1;
    if (!room || index === -1 || typeof x !== "number" || !Number.isFinite(x)) return;
    const clamped = Math.min(1, Math.max(0, x));
    setTarget(room.court, index, index === 1 ? 1 - clamped : clamped);
  }

  rematch(roomId: string, playerId: string, now = Date.now()): PaddleRoom | null {
    const room = this.rooms[roomId];
    if (!room || room.phase !== "finished" || !room.players.some((p) => p.id === playerId)) return null;
    room.firstServe = 1 - room.firstServe;
    this.startCountdown(room, now);
    return room;
  }

  leaveRoom(roomId: string, playerId: string): PaddleRoom | null {
    const room = this.rooms[roomId];
    const index = room?.players.findIndex((p) => p.id === playerId) ?? -1;
    if (!room || index === -1) return room ?? null;

    room.players.splice(index, 1);
    if (room.players.every((p) => p.isAi)) {
      delete this.rooms[roomId];
      return null;
    }
    room.ranked = false;
    room.phase = "waiting";
    room.court = createCourt();
    room.scores = [0, 0];
    room.winner = null;
    return room;
  }

  removePlayer(playerId: string): string[] {
    const affected = Object.keys(this.rooms).filter((id) => this.rooms[id]!.players.some((p) => p.id === playerId));
    affected.forEach((id) => this.leaveRoom(id, playerId));
    return affected;
  }

  getRoom(roomId: string): PaddleRoom | null {
    return this.rooms[roomId] ?? null;
  }

  /** Rooms that need simulating (counting down or playing). */
  activeRoomIds(): string[] {
    return Object.keys(this.rooms).filter((id) => {
      const phase = this.rooms[id]!.phase;
      return phase === "countdown" || phase === "playing";
    });
  }

  /** Advances one room by `dt` seconds. Returns true when the match just ended. */
  tick(roomId: string, dt: number, now: number): { finished: boolean } {
    const room = this.rooms[roomId];
    if (!room) return { finished: false };

    if (room.phase === "countdown") {
      if (now >= room.countdownEndsAt) {
        room.phase = "playing";
        serve(room.court, room.serveTowards);
      }
      return { finished: false };
    }
    if (room.phase !== "playing") return { finished: false };

    if (room.mode === "time" && !room.goldenPoint) {
      room.timeLeftMs = Math.max(0, room.timeLeftMs - dt * 1000);
      if (room.timeLeftMs === 0) {
        if (room.scores[0] !== room.scores[1]) return this.finish(room, room.scores[0] > room.scores[1] ? 0 : 1);
        room.goldenPoint = true;
      }
    }

    if (room.serveAt !== null) {
      if (now < room.serveAt) return { finished: false };
      room.serveAt = null;
      serve(room.court, room.serveTowards);
    }

    const aiPlayers = room.players.flatMap((p, i) => (p.isAi ? [i] : []));
    const { scorer } = step(room.court, dt, aiPlayers);
    if (scorer === null) return { finished: false };

    room.scores[scorer as 0 | 1] += 1;
    if (room.goldenPoint || (room.mode === "score" && room.scores[scorer as 0 | 1] >= POINTS_TO_WIN)) {
      return this.finish(room, scorer);
    }
    // The player who conceded receives the next serve.
    room.serveTowards = 1 - scorer;
    room.serveAt = now + SERVE_DELAY_MS;
    room.court.ball = { x: 0.5, y: COURT_HEIGHT / 2, vx: 0, vy: 0 };
    return { finished: false };
  }

  private finish(room: PaddleRoom, winner: number) {
    room.phase = "finished";
    room.winner = winner;
    room.serveAt = null;
    room.court.ball.vx = 0;
    room.court.ball.vy = 0;
    return { finished: true };
  }
}

export const paddleManager = new PaddleGameManager();
