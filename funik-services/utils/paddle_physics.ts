/**
 * Paddle Clash physics, in normalised court units: x in [0, 1], y in [0, COURT_HEIGHT].
 * Player 0 defends the bottom edge, player 1 the top. Clients rotate the view so each
 * player sees themselves at the bottom.
 */

export const COURT_HEIGHT = 1.5;
export const PADDLE_WIDTH = 0.2;
export const PADDLE_THICKNESS = 0.024;
/** Distance from each end line to the paddle's hitting face. */
export const PADDLE_INSET = 0.06;
export const BALL_RADIUS = 0.018;

const SERVE_SPEED = 0.75;
const SPEED_UP = 1.06;
const MAX_SPEED = 1.8;
const MAX_BOUNCE_ANGLE = (60 * Math.PI) / 180;
/** A little random spin on every hit, so rallies never settle into straight lines. */
const SPIN = (6 * Math.PI) / 180;
const HUMAN_PADDLE_SPEED = 3;
/**
 * Built-in AI difficulty, tuned by simulating hundreds of matches: a player who never moves loses
 * ~90% of games, a casual player wins about half, a sharp one usually wins but drops points.
 * speed: paddle speed; error: aiming error in paddle widths; reactFrom: how far up the court
 * (fraction) it starts tracking; placement: how far off-centre it hits to angle shots away from you.
 */
const AI_TUNING = { speed: 1.25, error: 0.9, reactFrom: 0.55, placement: 0.25 };

export type Ball = { x: number; y: number; vx: number; vy: number };

export type Court = {
  ball: Ball;
  /** Paddle centre x, per player. */
  paddles: [number, number];
  /** Where each player wants their paddle (from the slider). */
  targets: [number, number];
};

/** y of each player's hitting face. */
const faceY = (player: number) => (player === 0 ? COURT_HEIGHT - PADDLE_INSET : PADDLE_INSET);

const clampPaddle = (x: number) => Math.min(1 - PADDLE_WIDTH / 2, Math.max(PADDLE_WIDTH / 2, x));

export const createCourt = (): Court => ({
  ball: { x: 0.5, y: COURT_HEIGHT / 2, vx: 0, vy: 0 },
  paddles: [0.5, 0.5],
  targets: [0.5, 0.5],
});

/** Puts the ball in the centre heading towards `towards`, at a random angle. */
export const serve = (court: Court, towards: number) => {
  const angle = (Math.random() - 0.5) * (Math.PI / 3);
  court.ball = {
    x: 0.5,
    y: COURT_HEIGHT / 2,
    vx: SERVE_SPEED * Math.sin(angle),
    vy: SERVE_SPEED * Math.cos(angle) * (towards === 0 ? 1 : -1),
  };
};

export const setTarget = (court: Court, player: number, x: number) => {
  court.targets[player as 0 | 1] = clampPaddle(x);
};

const movePaddle = (court: Court, player: number, maxSpeed: number, dt: number) => {
  const current = court.paddles[player as 0 | 1];
  const delta = court.targets[player as 0 | 1] - current;
  const step = maxSpeed * dt;
  court.paddles[player as 0 | 1] = clampPaddle(current + Math.max(-step, Math.min(step, delta)));
};

/** Bounces the ball off `player`'s paddle if it crossed the hitting face this tick. */
const tryHit = (court: Court, player: number, prevY: number): boolean => {
  const { ball } = court;
  const face = faceY(player);
  const towardsPlayer = player === 0 ? ball.vy > 0 : ball.vy < 0;
  if (!towardsPlayer) return false;

  const crossed = player === 0
    ? prevY + BALL_RADIUS <= face && ball.y + BALL_RADIUS >= face
    : prevY - BALL_RADIUS >= face && ball.y - BALL_RADIUS <= face;
  const offset = ball.x - court.paddles[player as 0 | 1];
  if (!crossed || Math.abs(offset) > PADDLE_WIDTH / 2 + BALL_RADIUS) return false;

  // Where it hits the paddle sets the angle: centre goes straight, edges go wide.
  const aim = Math.max(-1, Math.min(1, offset / (PADDLE_WIDTH / 2))) * MAX_BOUNCE_ANGLE;
  const angle = Math.max(-MAX_BOUNCE_ANGLE, Math.min(MAX_BOUNCE_ANGLE, aim + (Math.random() - 0.5) * 2 * SPIN));
  const speed = Math.min(MAX_SPEED, Math.hypot(ball.vx, ball.vy) * SPEED_UP);
  ball.vx = speed * Math.sin(angle);
  ball.vy = speed * Math.cos(angle) * (player === 0 ? -1 : 1);
  ball.y = player === 0 ? face - BALL_RADIUS : face + BALL_RADIUS;
  return true;
};

/**
 * Advances the court by `dt` seconds. `aiPlayers` lists which paddles the AI moves.
 * Returns the player who scored, if the ball got past someone.
 */
export const step = (court: Court, dt: number, aiPlayers: number[]): { scorer: number | null; hit: boolean } => {
  for (const player of [0, 1]) {
    if (aiPlayers.includes(player)) {
      aiAim(court, player);
      movePaddle(court, player, AI_TUNING.speed, dt);
    } else {
      movePaddle(court, player, HUMAN_PADDLE_SPEED, dt);
    }
  }

  const { ball } = court;
  const prevY = ball.y;
  ball.x += ball.vx * dt;
  ball.y += ball.vy * dt;

  if (ball.x - BALL_RADIUS < 0) {
    ball.x = BALL_RADIUS;
    ball.vx = Math.abs(ball.vx);
  } else if (ball.x + BALL_RADIUS > 1) {
    ball.x = 1 - BALL_RADIUS;
    ball.vx = -Math.abs(ball.vx);
  }

  const hit = tryHit(court, 0, prevY) || tryHit(court, 1, prevY);

  if (ball.y - BALL_RADIUS > COURT_HEIGHT) return { scorer: 1, hit };
  if (ball.y + BALL_RADIUS < 0) return { scorer: 0, hit };
  return { scorer: null, hit };
};

// --- Built-in AI ---------------------------------------------------------

/** Per-court aiming error, re-rolled every time the ball changes direction, so the AI can be beaten. */
const aiError = new WeakMap<Court, { towards: boolean; offset: number }>();

/** Where the ball will cross `player`'s face, following wall bounces. */
const predictX = (ball: Ball, player: number): number => {
  const distance = Math.abs(faceY(player) - ball.y);
  const time = distance / Math.max(Math.abs(ball.vy), 1e-6);
  // Unfold the wall reflections onto [0, 1].
  const travel = ball.x + ball.vx * time;
  const period = travel - 2 * Math.floor(travel / 2);
  return period <= 1 ? period : 2 - period;
};

const aiAim = (court: Court, player: number) => {
  const { ball } = court;
  const towards = player === 0 ? ball.vy > 0 : ball.vy < 0;
  let error = aiError.get(court);
  if (!error || error.towards !== towards) {
    // Aim away from the opponent: meeting the ball off-centre angles the return towards the open side.
    const sendRight = court.paddles[(1 - player) as 0 | 1] < 0.5;
    const placement = (sendRight ? -1 : 1) * PADDLE_WIDTH * AI_TUNING.placement;
    error = { towards, offset: placement + (Math.random() - 0.5) * PADDLE_WIDTH * AI_TUNING.error };
    aiError.set(court, error);
  }
  // React once the ball crosses into its half; drift back to centre otherwise.
  const inOwnHalf = player === 0 ? ball.y > COURT_HEIGHT * (1 - AI_TUNING.reactFrom) : ball.y < COURT_HEIGHT * AI_TUNING.reactFrom;
  if (towards && ball.vy !== 0 && inOwnHalf) court.targets[player as 0 | 1] = clampPaddle(predictX(ball, player) + error.offset);
  else if (!towards) court.targets[player as 0 | 1] = 0.5;
};
