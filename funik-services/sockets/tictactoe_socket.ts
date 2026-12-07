import { Server, Socket } from "socket.io";
import { gameManager, isGameMode } from "./gameManager/tictactoe_manager.js";
import { recordTicTacToeMatch } from "../services/match_service.js";
import type { AuthUser } from "../auth/jwt.js";
import { createAiPlayer } from "./gameManager/room_player.js";
import { chooseTicTacToeMove } from "../ai/tictactoe_ai.js";
import { AI_OPPONENT_NAME, sendTaunt } from "../ai/taunts.js";
import type { RoomState } from "./gameManager/tictactoe_manager.js";

const isValidRoomId = (roomId: unknown): roomId is string =>
  typeof roomId === "string" && roomId.trim().length > 0 && roomId.length <= 64;

/** Short pause so the AI feels like it's thinking; its moves are instant otherwise. */
const AI_MOVE_DELAY_MS = 700;
const aiThinking = new Set<string>();
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Anything that, if it changes while the AI is thinking, makes its chosen move stale. */
const roomSnapshot = (roomId: string) => {
  const room = gameManager.getRoom(roomId);
  return room && JSON.stringify([room.board, room.turn, room.startingTurn, room.mode, room.players.map((p) => p.id)]);
};

/** The AI's reaction when a round ends in a room it plays in. */
function reactToRoundEnd(io: Server, roomId: string, room: RoomState) {
  const aiIndex = room.players.findIndex((p) => p.isAi);
  if (aiIndex === -1 || !room.winner) return;

  const aiSymbol = aiIndex === 0 ? "X" : "O";
  const score = `Score: you ${room.scores[aiIndex as 0 | 1]}, them ${room.scores[(1 - aiIndex) as 0 | 1]}.`;
  if (room.winner === "draw") sendTaunt(io, roomId, roomId, "draw", `Tic-tac-toe: the round ended in a draw. ${score}`);
  else if (room.winner === aiSymbol) sendTaunt(io, roomId, roomId, "ai_won", `Tic-tac-toe: you just won the round. ${score}`);
  else sendTaunt(io, roomId, roomId, "ai_lost", `Tic-tac-toe: your opponent just beat you this round. ${score}`);
}

/** Plays the AI's move if it's the AI's turn in this room. */
async function runAiTurn(io: Server, roomId: string): Promise<void> {
  const room = gameManager.getRoom(roomId);
  const ai = room?.players[room.turn];
  if (!room || !ai?.isAi || room.winner || room.players.length < 2 || aiThinking.has(roomId)) return;

  aiThinking.add(roomId);
  let stale = false;
  try {
    const snapshot = roomSnapshot(roomId);
    const move = chooseTicTacToeMove(room, room.turn);
    await sleep(AI_MOVE_DELAY_MS);
    if (roomSnapshot(roomId) !== snapshot) {
      stale = true;
      return;
    }

    const updated = gameManager.makeMove(roomId, ai.id, move.row, move.col);
    if (!updated) return;
    io.to(roomId).emit("room_state", updated);
    if (updated.winner) reactToRoundEnd(io, roomId, updated);
    else if (move.blocked) sendTaunt(io, roomId, roomId, "ai_blocked", `Tic-tac-toe: you just blocked your opponent's winning move.`);
  } catch (err) {
    console.error("[TicTacToe] AI turn failed:", err);
  } finally {
    aiThinking.delete(roomId);
  }
  // The room moved on while the AI was thinking (e.g. a new round where the AI starts): look again.
  if (stale) setImmediate(() => void runAiTurn(io, roomId));
}

export default function ticTacToeSocket(io: Server, socket: Socket) {

  socket.on("join_game_one", (roomId: unknown, mode: unknown, opponent: unknown) => {
    if (!isValidRoomId(roomId)) return;

    // "Play vs AI" only applies when creating a room; an existing room keeps its players.
    const vsAi = opponent === "ai" && !gameManager.getRoom(roomId);
    const user: AuthUser | null = socket.data.user ?? null;
    const room = gameManager.joinRoom(
      roomId,
      { id: socket.id, userId: user?.id ?? null, username: user?.username ?? null, isAi: false },
      isGameMode(mode) ? mode : "classic"
    );
    if (!room) {
      socket.emit("room_full", roomId);
      return;
    }
    if (vsAi) gameManager.joinRoom(roomId, createAiPlayer(roomId, AI_OPPONENT_NAME));

    socket.join(roomId);
    console.log(`[TicTacToe][${roomId}] Players:`, room.players.map((p) => p.username ?? `guest:${p.id}`));

    io.to(roomId).emit("room_state", room);
    void runAiTurn(io, roomId);
  });

  socket.on("player_move", (roomId: unknown, row: unknown, col: unknown) => {
    if (!isValidRoomId(roomId)) return;

    const room = gameManager.makeMove(roomId, socket.id, row, col);
    if (!room) {
      console.log("[TicTacToe] Invalid move:", { roomId, player: socket.id, row, col });
      return;
    }

    console.log("[TicTacToe] Move made:", {
      player: socket.id,
      position: [row, col],
      winner: room.winner,
      nextTurn: room.turn
    });

    io.to(roomId).emit("room_state", room);

    // Moves after a round ends are rejected, so a winner here means this move finished the round.
    if (room.winner) {
      recordTicTacToeMatch(room).catch((err) => console.error("[TicTacToe] Failed to record match:", err));
      reactToRoundEnd(io, roomId, room);
    }
    void runAiTurn(io, roomId);
  });

  socket.on("reset_game", (roomId: unknown) => {
    if (!isValidRoomId(roomId)) return;

    const room = gameManager.resetGame(roomId, socket.id);
    if (!room) return;

    console.log("[TicTacToe] Game reset by:", socket.id);
    io.to(roomId).emit("room_state", room);
    void runAiTurn(io, roomId);
  });

  socket.on("set_mode", (roomId: unknown, mode: unknown) => {
    if (!isValidRoomId(roomId) || !isGameMode(mode)) return;

    const room = gameManager.setMode(roomId, socket.id, mode);
    if (!room) return;

    console.log(`[TicTacToe][${roomId}] Mode set to ${mode} by:`, socket.id);
    io.to(roomId).emit("room_state", room);
    void runAiTurn(io, roomId);
  });

  socket.on("leave_game", (roomId: unknown) => {
    if (!isValidRoomId(roomId)) return;

    socket.leave(roomId);
    const room = gameManager.leaveRoom(roomId, socket.id);
    if (room) {
      io.to(roomId).emit("room_state", room);
    }
  });

  socket.on("disconnect", () => {
    const affectedRooms = gameManager.removePlayer(socket.id);

    affectedRooms.forEach(roomId => {
      const room = gameManager.getRoom(roomId);
      if (room) {
        io.to(roomId).emit("room_state", room);
      }
    });
  });
}
