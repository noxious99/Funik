import { findWinner, type Board } from "../utils/tictactoe_utils.js";
import type { RoomState } from "../sockets/gameManager/tictactoe_manager.js";

const SYMBOLS = ["X", "O"] as const;
const VANISHING_MAX_MARKS = 3;

type Cell = [row: number, col: number];
export type AiMove = { row: number; col: number; /** True when the move stopped the opponent winning. */ blocked: boolean };

const legalMoves = (board: Board): Cell[] =>
  board.flatMap((row, r) => row.flatMap((cell, c) => (cell === "" ? [[r, c] as Cell] : [])));

/** The mark that would disappear if `player` moved now (Vanishing mode only). */
const vanishingMark = (room: RoomState, player: number): Cell | undefined => {
  const own = room.moves[player as 0 | 1];
  return room.mode === "vanishing" && own.length >= VANISHING_MAX_MARKS ? own[0] : undefined;
};

/** Board after `player` marks `cell`, including Vanishing-mode removal. */
const boardAfter = (room: RoomState, player: number, [row, col]: Cell): Board => {
  const next = room.board.map((r) => [...r]) as Board;
  const vanishing = vanishingMark(room, player);
  if (vanishing) next[vanishing[0]]![vanishing[1]] = "";
  next[row]![col] = SYMBOLS[player]!;
  return next;
};

const winningMoves = (room: RoomState, player: number): Cell[] =>
  legalMoves(room.board).filter((cell) => findWinner(boardAfter(room, player, cell))?.symbol === SYMBOLS[player]);

const pick = <T>(items: T[]): T => items[Math.floor(Math.random() * items.length)]!;

/** Win if possible, else block, else take the centre, else a corner, else anything. Beatable with forks. */
export const chooseTicTacToeMove = (room: RoomState, ai: number): AiMove => {
  const legal = legalMoves(room.board);
  const isLegal = (cell: Cell) => legal.some(([r, c]) => r === cell[0] && c === cell[1]);
  const as = ([row, col]: Cell, blocked = false): AiMove => ({ row, col, blocked });

  const win = winningMoves(room, ai);
  if (win.length) return as(pick(win));
  const block = winningMoves(room, 1 - ai);
  if (block.length) return as(pick(block), true);
  if (isLegal([1, 1])) return as([1, 1]);
  const corners = ([[0, 0], [0, 2], [2, 0], [2, 2]] as Cell[]).filter(isLegal);
  return as(corners.length ? pick(corners) : pick(legal));
};
