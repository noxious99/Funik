// Mirrors funik-services/utils/paddle_physics.ts and paddle_manager.ts.
export const COURT_HEIGHT = 1.5;
export const PADDLE_WIDTH = 0.2;
export const PADDLE_THICKNESS = 0.024;
export const PADDLE_INSET = 0.06;
export const BALL_RADIUS = 0.018;

export type PaddleMode = "score" | "time";
export type PaddlePhase = "waiting" | "countdown" | "playing" | "finished";

export const PADDLE_MODE_INFO: Record<PaddleMode, { label: string, description: string }> = {
    score: { label: "First to 7", description: "First player to score 7 points wins." },
    time: { label: "2-minute match", description: "Most points when time runs out. A tie goes to a golden point." },
};

export type PaddleRoomInfo = {
    players: { id: string, username: string | null, userId: string | null, isAi: boolean }[]
    mode: PaddleMode
    ranked: boolean
    pointsToWin: number
}

export type PaddleFrame = {
    phase: PaddlePhase
    /** x, y, vx, vy in court units (player 0's view). */
    ball: [number, number, number, number]
    paddles: [number, number]
    scores: [number, number]
    timeLeftMs: number
    goldenPoint: boolean
    countdownMs: number
    /** The ball is resting before the next serve. */
    serving: boolean
    winner: number | null
}
