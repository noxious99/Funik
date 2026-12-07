import { config } from "../config.js";

/**
 * Tiny provider-agnostic client for one-line AI taunts.
 * Cost controls: short prompts, small output caps, reasoning off, a daily request ceiling,
 * and a cooldown on any provider that is overloaded or rate-limited.
 */

const TIMEOUT_MS = 4000;
const COOLDOWN_MS = 60_000;
/** A rejected key won't fix itself; stop spending budget on it for a while. */
const AUTH_COOLDOWN_MS = 10 * 60_000;
const MAX_OUTPUT_TOKENS = 40;

type Provider = {
  name: string;
  enabled: () => boolean;
  complete: (system: string, prompt: string) => Promise<Response>;
  extract: (data: unknown) => string | undefined;
};

const providers: Provider[] = [
  {
    name: "groq",
    enabled: () => Boolean(config.groqApiKey),
    complete: (system, prompt) =>
      fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${config.groqApiKey}` },
        signal: AbortSignal.timeout(TIMEOUT_MS),
        body: JSON.stringify({
          model: config.groqModel,
          messages: [{ role: "system", content: system }, { role: "user", content: prompt }],
          max_completion_tokens: MAX_OUTPUT_TOKENS,
          temperature: 1,
          // Reasoning tokens are billed output; a taunt doesn't need them.
          ...(config.groqModel.includes("qwen") ? { reasoning_effort: "none" } : {}),
          ...(config.groqModel.includes("gpt-oss") ? { reasoning_effort: "low" } : {}),
        }),
      }),
    extract: (data) => (data as { choices?: { message?: { content?: string } }[] }).choices?.[0]?.message?.content,
  },
  {
    name: "gemini",
    enabled: () => Boolean(config.geminiApiKey),
    complete: (system, prompt) =>
      fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.geminiModel)}:generateContent`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": config.geminiApiKey },
        signal: AbortSignal.timeout(TIMEOUT_MS),
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: {
            maxOutputTokens: MAX_OUTPUT_TOKENS,
            temperature: 1,
            thinkingConfig: config.geminiModel.startsWith("gemini-2") ? { thinkingBudget: 0 } : { thinkingLevel: "low" },
          },
        }),
      }),
    extract: (data) =>
      (data as { candidates?: { content?: { parts?: { text?: string }[] } }[] }).candidates?.[0]?.content?.parts
        ?.map((part) => part.text ?? "").join(""),
  },
];

const cooldownUntil = new Map<string, number>();
const usage = { day: "", calls: 0 };

/** Counts a request against today's budget; false once the budget is spent. */
const takeFromDailyBudget = (): boolean => {
  const today = new Date().toISOString().slice(0, 10);
  if (usage.day !== today) {
    usage.day = today;
    usage.calls = 0;
  }
  if (usage.calls >= config.aiDailyLlmCalls) return false;
  usage.calls += 1;
  return true;
};

export const isLlmEnabled = (): boolean => providers.some((p) => p.enabled());

export const llmUsageToday = () => ({ ...usage, limit: config.aiDailyLlmCalls });

/** Keeps a model-written line short, single-line and unquoted. */
export const cleanLine = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const text = value.replace(/\s+/g, " ").replace(/^["'“”]+|["'“”]+$/g, "").trim();
  return text ? text.slice(0, 140) : null;
};

/**
 * Returns one short line from the first available provider, or null if none could answer
 * (no keys, daily budget spent, all providers cooling down or failing).
 */
export async function generateLine(system: string, prompt: string): Promise<string | null> {
  for (const provider of providers) {
    if (!provider.enabled() || Date.now() < (cooldownUntil.get(provider.name) ?? 0)) continue;
    if (!takeFromDailyBudget()) return null;

    try {
      const res = await provider.complete(system, prompt);
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) cooldownUntil.set(provider.name, Date.now() + AUTH_COOLDOWN_MS);
        else if (res.status === 429 || res.status >= 500) cooldownUntil.set(provider.name, Date.now() + COOLDOWN_MS);
        console.warn(`[AI] ${provider.name} returned ${res.status}; trying the next option.`);
        continue;
      }
      const line = cleanLine(provider.extract(await res.json()));
      if (line) return line;
    } catch (err) {
      const reason = (err as Error).name === "TimeoutError" ? "timeout" : (err as Error).message;
      console.warn(`[AI] ${provider.name} failed (${reason}); trying the next option.`);
    }
  }
  return null;
}
