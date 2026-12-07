export const GAME_KEYS = {
    TIC_TAC_TOE: "tic_tac_toe",
    BATTLESHIP: "battle_ship",
    PADDLE_CLASH: "paddle_clash",
} as const;

export const gameObject: Record<string, string> = {
    [GAME_KEYS.TIC_TAC_TOE]: "Tic-Tac-Toe",
    [GAME_KEYS.BATTLESHIP]: "Battle Ship",
    [GAME_KEYS.PADDLE_CLASH]: "Paddle Clash",
}

/** Game ids as stored in match history on the server. */
export const MATCH_GAME_NAMES: Record<string, string> = {
    tic_tac_toe: "Tic-Tac-Toe",
    battleship: "Battle Ship",
    paddle_clash: "Paddle Clash",
}
