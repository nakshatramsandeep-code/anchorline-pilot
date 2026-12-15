import { q } from "./db";
import { LIMITS } from "./limits";
import { ingestNews } from "./news";
import { analyzeNews, judgeCallsToday } from "./analyze";
import { hm } from "./time";
import { PILOT_START, PILOT_END } from "./engine";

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

// News is scanned about once an hour around the clock (every 25+ minutes while the market is open), so overnight and
// pre-market news is already read and judged when the session opens. Limits: at most 40 scans a day, not in the first 5
// or last 15 minutes of the session, and the AI judge is capped per day. Scans only run during the pilot (the day before it starts to its last day).
const addDays = (d: string, n: number) => new Date(new Date(`${d}T12:00:00Z`).getTime() + n * 86400e3).toISOString().slice(0, 10);

export async function maybeScan(env: Env, force = false) {
  const day = await q<any>("SELECT count(*)::int n, max(ts) last FROM scans WHERE et_date = $1::date", [env.etDate]);
  const scansToday = day[0].n as number;
  const last = day[0].last ? new Date(day[0].last).getTime() : null;
  const gapMin = env.isOpen ? LIMITS.minScanGapMin : LIMITS.offHoursGapMin;
  const gapOk = last == null || Date.now() - last >= gapMin * 60e3;

  if (!force && (env.etDate < addDays(PILOT_START, -1) || env.etDate > PILOT_END)) return { ran: false, why: "outside the pilot window" };
  const inEdge = env.isOpen && (env.etMin < hm(9, 30) + LIMITS.skipFirstMin || env.etMin >= hm(16, 0) - LIMITS.skipLastMin);
  if (!force && inEdge) return { ran: false, why: "inside the first 5 / last 15 minutes of the session" };
  if (!force && scansToday >= LIMITS.maxScansPerDay) return { ran: false, why: `daily scan limit reached (${LIMITS.maxScansPerDay})` };
  if (!force && !gapOk) return { ran: false, why: `last scan was under ${gapMin} minutes ago` };

  const kind = env.isOpen ? "session" : "offhours";
  const behind = await isBehind(env.etDate);
  const limit = behind ? LIMITS.scanItemsBehind : LIMITS.scanItems;
  const added = await ingestNews();
  const a = await analyzeNews(limit, env.etDate);
  const note = a.capped ? `AI-call cap of ${LIMITS.judgeCallsPerDay} a day reached` : behind ? "behind on trade pace: reading extra items" : "";
  await q("INSERT INTO scans(et_date, kind, added, analyzed, signals, calls, item_limit, note) VALUES ($1::date,$2,$3,$4,$5,$6,$7,$8)",
    [env.etDate, kind, Object.values(added).filter((v) => typeof v === "number").reduce((s: number, v) => s + (v as number), 0), a.analyzed, a.signals, a.calls, limit, note]);
  return { ran: true, kind, scan_no: scansToday + 1, item_limit: limit, sources: added, ...a, judge_calls_today: await judgeCallsToday(env.etDate) };
}
