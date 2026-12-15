import { q } from "./db";

// Gemini via REST with JSON-schema output. Token usage is logged for the daily cost panel.
// Prices are USD per 1M tokens (estimates; override via env if the model/pricing changes).
const PRICES: { match: RegExp; in: number; out: number }[] = [
  { match: /pro/, in: 1.25, out: 10 },
  { match: /flash-lite/, in: 0.1, out: 0.4 },
  { match: /flash/, in: 0.3, out: 2.5 },
];
const CANDIDATES = ["gemini-3.5-flash", "gemini-3.5-flash-lite", "gemini-flash-latest", "gemini-2.5-flash"];
let working: string | null = null; // remembered per warm instance
const modelOrder = () => [...new Set([working, process.env.GEMINI_MODEL, ...CANDIDATES].filter(Boolean) as string[])];

export function estimateCost(m: string, inTok: number, outTok: number): number {
  const p = PRICES.find((x) => x.match.test(m)) ?? PRICES[PRICES.length - 1];
  const inP = Number(process.env.LLM_PRICE_IN ?? p.in), outP = Number(process.env.LLM_PRICE_OUT ?? p.out);
  return (inTok * inP + outTok * outP) / 1_000_000;
}

export async function gemini<T>(purpose: string, system: string, user: string, schema: any): Promise<T> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("GEMINI_API_KEY not set");
  let m = modelOrder()[0];
  const order = modelOrder();
  let mi = 0;
  const urlFor = (name: string) => `https://generativelanguage.googleapis.com/v1beta/models/${name}:generateContent`;
  const mkBody = (thinking: boolean) => ({
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: "user", parts: [{ text: user }] }],
    generationConfig: {
      temperature: 0.2,
      responseMimeType: "application/json",
      responseSchema: schema,
      ...(thinking ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
    },
  });
  let thinking = true;
  let lastErr: any;
  const trail: string[] = [];
  const note = (mm: string, st: number | string, t: string) => trail.push(`${mm}: ${st} ${String(t).replace(/\s+/g, " ").slice(0, 110)}`);
  for (let i = 0; i < 4; i++) {
    let res: Response, text: string;
    try {
      res = await fetch(urlFor(m), { method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": key }, body: JSON.stringify(mkBody(thinking)), cache: "no-store", signal: AbortSignal.timeout(60000) });
      text = await res.text();
    } catch (e: any) {
      // Network failure or timeout: try the next model, then back off.
      lastErr = new Error(`Gemini request failed: ${e?.message ?? e}`); note(m, "network", e?.message ?? e);
      if (mi < order.length - 1) { mi++; m = order[mi]; thinking = true; i--; continue; }
      await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
      continue;
    }
    if (res.status === 400) {
      // Some models reject the "no thinking" setting; retry once without it, then move to the next model.
      if (thinking) { thinking = false; continue; }
      lastErr = new Error(`Gemini 400 on ${m}: ${text.slice(0, 160)}`); note(m, 400, text);
      if (mi < order.length - 1) { mi++; m = order[mi]; thinking = true; i--; continue; }
      throw lastErr;
    }
    if ((res.status === 404 || /no longer available|not found|not supported/i.test(text)) && !res.ok && mi < order.length - 1) { mi++; m = order[mi]; lastErr = new Error(`Gemini ${res.status}: ${text.slice(0, 160)}`); note(m, res.status, text); i--; continue; }
    if (res.status === 429 || res.status >= 500) {
      lastErr = new Error(`Gemini ${res.status}: ${text.slice(0, 200)}`); note(m, res.status, text);
      // Quota and overload limits are per model: move on to the next model in the chain instead of retrying the same one.
      if (mi < order.length - 1) { mi++; m = order[mi]; i--; continue; }
      await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
      continue;
    }
    if (!res.ok) { note(m, res.status, text); throw new Error(`Gemini failed on every model. ${trail.join(" | ")}`.slice(0, 900)); }
    working = m;
    const data = JSON.parse(text);
    const u = data.usageMetadata ?? {};
    const inTok = u.promptTokenCount ?? 0, outTok = (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0);
    await q("INSERT INTO llm_calls(purpose, model, in_tokens, out_tokens, cost_usd) VALUES ($1,$2,$3,$4,$5)", [purpose, m, inTok, outTok, estimateCost(m, inTok, outTok)]).catch(() => {});
    const out = data.candidates?.[0]?.content?.parts?.map((p: any) => p.text ?? "").join("") ?? "";
    try { return JSON.parse(out) as T; } catch { lastErr = new Error("Gemini returned non-JSON output"); continue; }
  }
  throw new Error(`Gemini failed on every model. ${trail.join(" | ")}`.slice(0, 900));
}
