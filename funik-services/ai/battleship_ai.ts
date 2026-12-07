import { BOARD_SIZE, FLEET, isShipSunk, shipCells, type PlacedShip, type Shot } from "../utils/battleship_utils.js";

type Target = { row: number; col: number; score: number };

/**
 * Scores every unshot cell by how many ways the remaining enemy ships could cover it.
 * Placements through unsunk hits are weighted heavily, so the AI finishes off damaged ships.
 */
export const rankTargets = (shots: Shot[], enemyFleet: PlacedShip[]): Target[] => {
  const sunk = enemyFleet.filter((ship) => isShipSunk(ship, shots));
  const sunkCells = new Set(sunk.flatMap(shipCells).map(([r, c]) => `${r},${c}`));
  const shotAt = new Map(shots.map((s) => [`${s.row},${s.col}`, s]));
  const remainingSizes = FLEET.filter(({ id }) => !sunk.some((ship) => ship.id === id)).map(({ size }) => size);

  const scores = new Map<string, number>();
  for (const size of remainingSizes) {
    for (const horizontal of [true, false]) {
      for (let row = 0; row < BOARD_SIZE; row++) {
        for (let col = 0; col < BOARD_SIZE; col++) {
          const cells = Array.from({ length: size }, (_, i) => (horizontal ? `${row},${col + i}` : `${row + i},${col}`));
          if (horizontal ? col + size > BOARD_SIZE : row + size > BOARD_SIZE) continue;
          // A ship can't sit on a miss or on an already-sunk ship.
          if (cells.some((key) => sunkCells.has(key) || shotAt.get(key)?.hit === false)) continue;

          const hitsCovered = cells.filter((key) => shotAt.get(key)?.hit).length;
          const weight = 1 + hitsCovered * 50;
          for (const key of cells) {
            if (!shotAt.has(key)) scores.set(key, (scores.get(key) ?? 0) + weight);
          }
        }
      }
    }
  }

  return [...scores.entries()]
    .map(([key, score]) => {
      const [row, col] = key.split(",").map(Number) as [number, number];
      return { row, col, score };
    })
    .sort((a, b) => b.score - a.score || Math.random() - 0.5);
};

/** The AI's next shot: usually the strongest target, sometimes the 2nd or 3rd so it isn't predictable. */
export const chooseBattleshipShot = (shots: Shot[], enemyFleet: PlacedShip[]): { row: number; col: number } => {
  const ranked = rankTargets(shots, enemyFleet);
  const roll = Math.random();
  const choice = roll < 0.7 ? ranked[0] : roll < 0.9 ? ranked[1] ?? ranked[0] : ranked[2] ?? ranked[0];
  return { row: choice!.row, col: choice!.col };
};
