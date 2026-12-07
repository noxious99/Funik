import type { Server } from "socket.io";
import { generateLine } from "./llm.js";

/** The moments worth a line from the AI. Everything else plays silently, which keeps LLM usage low. */
export type TauntEvent =
  | "ai_won"
  | "ai_lost"
  | "draw"
  | "ai_blocked"
  | "battle_start"
  | "ai_sank"
  | "ai_ship_sunk";

/** Used when no LLM is configured, the daily budget is spent, or every provider is busy. */
const BUILT_IN_LINES: Record<TauntEvent, string[]> = {
  ai_won: ["Good game! Better luck next round.", "And that's how it's done!", "Victory tastes like silicon.", "Want a rematch? I'm warmed up now."],
  ai_lost: ["Well played! I'll get you next time.", "Okay, you earned that one.", "Rematch? I demand a rematch!", "Huh. Didn't see that coming."],
  draw: ["A draw! We're evenly matched.", "Stalemate. Again?", "Nobody wins, nobody cries."],
  ai_blocked: ["Nice try, but not today!", "I saw that one coming.", "Blocked! Try something sneakier."],
  battle_start: ["Fleet deployed. Ready when you are, captain!", "My ships are hidden well. Good luck!", "Let the hunt begin!"],
  ai_sank: ["Down she goes!", "One less ship to worry about.", "Direct hit... and sunk!"],
  ai_ship_sunk: ["Ouch! That was my favourite ship.", "Lucky shot!", "You'll pay for that one."],
};

const SYSTEM_PROMPT =
  "You are Funik Bot, a playful opponent on a casual games site. " +
  "Reply with ONE short, good-natured line of friendly trash talk (max 12 words) reacting to the moment, " +
  "spoken by you to your opponent. Tease the game, never insult the player. No quotes, no emojis, family-safe.";

// Per-room throttling so a player can't farm requests (e.g. by spamming new rounds).
const MIN_GAP_MS = 6000;
const MAX_PER_HOUR = 30;
const roomUsage = new Map<string, { last: number; windowStart: number; count: number }>();

const allowedFor = (key: string, important: boolean): boolean => {
  const now = Date.now();
  if (roomUsage.size > 2000) {
    for (const [k, v] of roomUsage) if (now - v.last > 3_600_000) roomUsage.delete(k);
  }
  const usage = roomUsage.get(key) ?? { last: 0, windowStart: now, count: 0 };
  if (now - usage.windowStart > 3_600_000) {
    usage.windowStart = now;
    usage.count = 0;
  }
  // Game-over lines skip the gap (they matter most) but still count toward the hourly cap.
  if (usage.count >= MAX_PER_HOUR || (!important && now - usage.last < MIN_GAP_MS)) return false;
  usage.last = now;
  usage.count += 1;
  roomUsage.set(key, usage);
  return true;
};

const pick = (lines: string[]) => lines[Math.floor(Math.random() * lines.length)]!;

/**
 * Sends the AI's reaction to `channel`. Runs in the background so moves never wait on an LLM.
 * `situation` is a short factual description of the moment for the model.
 */
export function sendTaunt(io: Server, channel: string, roomId: string, event: TauntEvent, situation: string): void {
  const important = event === "ai_won" || event === "ai_lost" || event === "draw";
  if (!allowedFor(channel, important)) return;

  void generateLine(SYSTEM_PROMPT, situation)
    .then((line) => line ?? pick(BUILT_IN_LINES[event]))
    .then((text) => io.to(channel).emit("ai_message", { roomId, text }));
}

/** Display name for the AI opponent in "Play vs AI" rooms. */
export const AI_OPPONENT_NAME = "Funik Bot";
