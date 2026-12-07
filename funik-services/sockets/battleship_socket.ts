import { Server, Socket } from "socket.io";
import { battleshipManager } from "./gameManager/battleship_manager.js";
import { createAiPlayer } from "./gameManager/room_player.js";
import { recordMatch } from "../services/match_service.js";
import { chooseBattleshipShot } from "../ai/battleship_ai.js";
import { AI_OPPONENT_NAME, sendTaunt } from "../ai/taunts.js";
import { FLEET, findShipAt, isShipSunk, randomFleet, type PlacedShip, type Shot } from "../utils/battleship_utils.js";
import type { AuthUser } from "../auth/jwt.js";

const isValidRoomId = (roomId: unknown): roomId is string =>
  typeof roomId === "string" && roomId.trim().length > 0 && roomId.length <= 64;

// Socket.IO rooms are shared across games, so namespace them to avoid clashing with tic-tac-toe room ids.
const channel = (roomId: string) => `battleship:${roomId}`;

/** Short pause so the AI feels like it's aiming; its shots are instant otherwise. */
const AI_SHOT_DELAY_MS = 800;
const aiThinking = new Set<string>();
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Each player gets their own view, since ship positions are secret. */
const broadcast = (io: Server, roomId: string) => {
  const room = battleshipManager.getRoom(roomId);
  if (!room) return;
  for (const player of room.players) {
    if (!player.isAi) io.to(player.id).emit("bs_state", battleshipManager.viewFor(room, player.id));
  }
};

/** Gives every AI in the room a freshly randomised fleet (on creation and after each rematch). */
const deployAiFleets = (roomId: string) => {
  battleshipManager.getRoom(roomId)?.players
    .filter((p) => p.isAi && !p.fleet)
    .forEach((ai) => battleshipManager.placeFleet(roomId, ai.id, randomFleet()));
};

/** The ship a shot just sank, if any. */
const sunkBy = (shot: Shot | undefined, targetFleet: PlacedShip[], shooterShots: Shot[]): PlacedShip | undefined => {
  const ship = shot?.hit ? findShipAt(targetFleet, shot.row, shot.col) : undefined;
  return ship && isShipSunk(ship, shooterShots) ? ship : undefined;
};

const shipsAfloat = (fleet: PlacedShip[], shots: Shot[]) => fleet.filter((ship) => !isShipSunk(ship, shots)).length;

/** The AI's reaction to the latest shot in a room it plays in: only sinkings and the final shot. */
function reactToShot(io: Server, roomId: string) {
  const room = battleshipManager.getRoom(roomId);
  const ai = room?.players.find((p) => p.isAi);
  const human = room?.players.find((p) => !p.isAi);
  if (!room || !ai?.fleet || !human?.fleet) return;

  const shooterIsAi = room.phase === "finished" ? room.players[room.winner!] === ai : room.players[room.turn] === human;
  const score = `Ships afloat: you ${shipsAfloat(ai.fleet, human.shots)}, them ${shipsAfloat(human.fleet, ai.shots)} of ${FLEET.length}.`;

  if (room.phase === "finished") {
    const event = room.players[room.winner!] === ai ? "ai_won" : "ai_lost";
    sendTaunt(io, channel(roomId), roomId, event, event === "ai_won"
      ? "Battleship: you just sank your opponent's last ship and won." : "Battleship: your opponent just sank your last ship. You lost.");
    return;
  }
  if (shooterIsAi) {
    const ship = sunkBy(ai.shots.at(-1), human.fleet, ai.shots);
    if (ship) sendTaunt(io, channel(roomId), roomId, "ai_sank", `Battleship: you just sank their ${ship.id}. ${score}`);
  } else {
    const ship = sunkBy(human.shots.at(-1), ai.fleet, human.shots);
    if (ship) sendTaunt(io, channel(roomId), roomId, "ai_ship_sunk", `Battleship: your opponent just sank your ${ship.id}. ${score}`);
  }
}

/** Anything that, if it changes while the AI is aiming, makes its chosen shot stale. */
const roomSnapshot = (roomId: string) => {
  const room = battleshipManager.getRoom(roomId);
  return room && JSON.stringify([room.phase, room.turn, room.players.map((p) => [p.id, p.shots.length])]);
};

/** Fires the AI's shot if it's the AI's turn in this room. */
async function runAiTurn(io: Server, roomId: string): Promise<void> {
  const room = battleshipManager.getRoom(roomId);
  const ai = room?.players[room.turn];
  const human = room?.players[1 - room.turn];
  if (!room || !ai?.isAi || !human?.fleet || !ai.fleet || room.phase !== "battle" || aiThinking.has(roomId)) return;

  aiThinking.add(roomId);
  let stale = false;
  try {
    const snapshot = roomSnapshot(roomId);
    // Only the opponent's sunk ships are derived from their fleet; afloat ships stay hidden from the AI.
    const shot = chooseBattleshipShot([...ai.shots], human.fleet);
    await sleep(AI_SHOT_DELAY_MS);
    if (roomSnapshot(roomId) !== snapshot) {
      stale = true;
      return;
    }

    if (!battleshipManager.fire(roomId, ai.id, shot.row, shot.col)) return;
    broadcast(io, roomId);
    reactToShot(io, roomId);
  } catch (err) {
    console.error("[Battleship] AI turn failed:", err);
  } finally {
    aiThinking.delete(roomId);
  }
  if (stale) setImmediate(() => void runAiTurn(io, roomId));
}

export default function battleshipSocket(io: Server, socket: Socket) {
  socket.on("bs_join", (roomId: unknown, opponent: unknown) => {
    if (!isValidRoomId(roomId)) return;

    // "Play vs AI" only applies when creating a room; an existing room keeps its players.
    const vsAi = opponent === "ai" && !battleshipManager.getRoom(roomId);
    const user: AuthUser | null = socket.data.user ?? null;
    const room = battleshipManager.joinRoom(roomId, {
      id: socket.id,
      userId: user?.id ?? null,
      username: user?.username ?? null,
      isAi: false,
    });
    if (!room) {
      socket.emit("bs_room_full", roomId);
      return;
    }
    if (vsAi) {
      battleshipManager.joinRoom(roomId, createAiPlayer(roomId, AI_OPPONENT_NAME));
      deployAiFleets(roomId);
    }

    socket.join(channel(roomId));
    console.log(`[Battleship][${roomId}] Players:`, room.players.map((p) => p.username ?? `guest:${p.id}`));
    broadcast(io, roomId);
  });

  socket.on("bs_place", (roomId: unknown, fleet: unknown) => {
    if (!isValidRoomId(roomId)) return;

    const result = battleshipManager.placeFleet(roomId, socket.id, fleet);
    if ("error" in result) {
      socket.emit("bs_error", result.error);
      return;
    }
    if (result.room.phase === "battle") {
      console.log(`[Battleship][${roomId}] Battle started`);
      if (result.room.players.some((p) => p.isAi)) {
        sendTaunt(io, channel(roomId), roomId, "battle_start", "Battleship: both fleets are deployed and the battle is starting.");
      }
    }
    broadcast(io, roomId);
    void runAiTurn(io, roomId);
  });

  socket.on("bs_unready", (roomId: unknown) => {
    if (!isValidRoomId(roomId)) return;
    if (battleshipManager.unready(roomId, socket.id)) broadcast(io, roomId);
  });

  socket.on("bs_fire", (roomId: unknown, row: unknown, col: unknown) => {
    if (!isValidRoomId(roomId)) return;

    const result = battleshipManager.fire(roomId, socket.id, row, col);
    if (!result) return;
    broadcast(io, roomId);

    const { room, finished } = result;
    if (finished && room.ranked) {
      console.log(`[Battleship][${roomId}] Winner:`, room.players[room.winner!]?.username);
      recordMatch({
        game: "battleship",
        mode: "classic",
        players: room.players.map((p) => ({ userId: p.userId!, username: p.username! })),
        winnerIndex: room.winner,
      }).catch((err) => console.error("[Battleship] Failed to record match:", err));
    }
    if (room.players.some((p) => p.isAi)) reactToShot(io, roomId);
    void runAiTurn(io, roomId);
  });

  socket.on("bs_rematch", (roomId: unknown) => {
    if (!isValidRoomId(roomId)) return;
    if (!battleshipManager.rematch(roomId, socket.id)) return;
    deployAiFleets(roomId);
    broadcast(io, roomId);
  });

  socket.on("bs_leave", (roomId: unknown) => {
    if (!isValidRoomId(roomId)) return;

    socket.leave(channel(roomId));
    if (battleshipManager.leaveRoom(roomId, socket.id)) broadcast(io, roomId);
  });

  socket.on("disconnect", () => {
    battleshipManager.removePlayer(socket.id).forEach((roomId) => broadcast(io, roomId));
  });
}
