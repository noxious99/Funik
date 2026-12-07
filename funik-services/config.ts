import dotenv from "dotenv";

dotenv.config();

const mongoUri = process.env.MONGODB_URI?.trim() || "";
const jwtSecret = process.env.JWT_SECRET?.trim() || "";

if (mongoUri && jwtSecret.length < 32) {
  throw new Error("JWT_SECRET must be set to at least 32 characters when MONGODB_URI is configured.");
}

export const config = {
  port: Number(process.env.PORT) || 8000,
  // Comma-separated list of allowed origins, e.g. "https://funik.vercel.app,http://localhost:5173".
  // Falls back to allowing any origin when unset.
  corsOrigin: process.env.CORS_ORIGIN
    ? process.env.CORS_ORIGIN.split(",").map((origin) => origin.trim())
    : "*" as const,
  mongoUri,
  jwtSecret,
  jwtExpiresIn: "7d",
  /**
   * LLM providers for the AI opponent's taunts (moves are always played by the built-in AI).
   * Tried in order: Groq, then Gemini, then built-in lines. Any can be left empty.
   */
  groqApiKey: process.env.GROQ_API_KEY?.trim() || "",
  groqModel: process.env.GROQ_MODEL?.trim() || "qwen/qwen3.8-27b",
  geminiApiKey: process.env.GEMINI_API_KEY?.trim() || "",
  geminiModel: process.env.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite",
  /** Hard ceiling on LLM requests per UTC day, kept under Groq's free-tier limit (1,000/day). */
  aiDailyLlmCalls: Number(process.env.AI_DAILY_LLM_CALLS) || 900,
  /** Accounts, stats and the leaderboard need a database; without one the server runs guest-only. */
  authEnabled: Boolean(mongoUri),
};
