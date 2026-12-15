import { q } from "./db";
import { LIMITS } from "./limits";
import { ingestNews } from "./news";
import { analyzeNews, judgeCallsToday } from "./analyze";
import { hm } from "./time";
import { PILOT_START } from "./engine";

type Env = { isOpen: boolean; etDate: string; etMin: number; weekday: string };

function weekdaysBetween(a: string, b: string): number {
  let n = 0;
  for (let d = new Date(`${a}T12:00:00Z`); d <= new Date(`${b}T12:00:00Z`); d = new Date(d.getTime() + 86400e3)) { const w = d.getUTCDay(); if (w !== 0 && w !== 6) n++; }
  return n;
}

// Behind on trades = fewer started than the pace needed for 20 completed trades (about 5 a day).
async function isBehind(etDate: string): Promise<boolean> {
  const [{ c }] = await q<{ c: string }>("SELECT count(*)::text c FROM trades WHERE status <> 'failed'");
  const days = Math.max(1, weekdaysBetween(PILOT_START, etDate));
  return Number(c) < LIMITS.tradesPerDayPace * days;
}

// The news scan is rate-limited: market open, not in the first 5 / last 15 minutes of the session,
// at most 10 scans a day, at least 25 minutes apart. One extra pre-market scan runs before the evening report
// so the report can say what the system is watching. Every scan counts toward the same daily limits.
export async function maybeScan(env: Env, force = false) {
  const day = await q<any>("SELECT count(*)::int n, max(ts) last FROM scans WHERE et_date = $1::date", [env.etDate]);
  const scansToday = day[0].n as number;
  const last = day[0].last ? new Date(day[0].last).getTime() : null;
  const gapOk = last == null || Date.now() - last >= LIMITS.minScanGapMin * 60e3;
  const weekday = !["Sat", "Sun"].includes(env.weekday);

  const inSession = env.isOpen && env.etMin >= hm(9, 30) + LIMITS.skipFirstMin && env.etMin < hm(16, 0) - LIMITS.skipLastMin;
  let kind: "session" | "premarket" | null = null;
  if (inSession) kind = "session";
  else if (!env.isOpen && weekday && env.etMin >= hm(7, 0) && env.etMin < hm(9, 25)) {
    const pre = await q("SELECT 1 FROM scans WHERE et_date=$1::date AND kind='premarket'", [env.etDate]);
    if (!pre.length) kind = "premarket";
  }
  if (force && !kind) kind = "session";

  if (!kind) return { ran: false, why: env.isOpen ? "inside the first 5 / last 15 minutes of the session" : "market closed" };
  if (!force && scansToday >= LIMITS.maxScansPerDay) return { ran: false, why: `daily scan limit reached (${LIMITS.maxScansPerDay})` };
  if (!force && !gapOk) return { ran: false, why: `last scan was under ${LIMITS.minScanGapMin} minutes ago` };

  const behind = await isBehind(env.etDate);
  const limit = behind ? LIMITS.scanItemsBehind : LIMITS.scanItems;
  const added = await ingestNews();
  const a = await analyzeNews(limit, env.etDate);
  const note = a.capped ? `AI-call cap of ${LIMITS.judgeCallsPerDay} a day reached` : behind ? "behind on trade pace: reading extra items" : "";
  await q("INSERT INTO scans(et_date, kind, added, analyzed, signals, calls, item_limit, note) VALUES ($1::date,$2,$3,$4,$5,$6,$7,$8)",
    [env.etDate, kind, Object.values(added).filter((v) => typeof v === "number").reduce((s: number, v) => s + (v as number), 0), a.analyzed, a.signals, a.calls, limit, note]);
  return { ran: true, kind, scan_no: scansToday + 1, item_limit: limit, sources: added, ...a, judge_calls_today: await judgeCallsToday(env.etDate) };
}
