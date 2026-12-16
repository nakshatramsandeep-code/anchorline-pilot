import * as A from "./alpaca";
import { claim, ensureSchema, log, q } from "./db";
import { getConfig } from "./config";
import { maybeScan } from "./scan";
import { Ctx, decide, monitor, snapshotEquity, PILOT_END, PILOT_START, CASE_WRAP_DATE } from "./engine";
import { processInbox } from "./email";
import { sendDailyReport } from "./report";
import { etParts, hm } from "./time";
import { resolveShadows, tuneParams } from "./learn";

// One tick = look at the clock and do whatever is due. Safe to run late, twice, or concurrently (locked + idempotent).
export async function runTick(force: string[] = []) {
  await ensureSchema();
  const out: Record<string, unknown> = { at: new Date().toISOString() };
  if (!(await claim("tick-lock", 240))) return { skipped: "another tick is running" };
  try {
    const et = etParts();
    out.et = `${et.date} ${String(Math.floor(et.minutes / 60)).padStart(2, "0")}:${String(et.minutes % 60).padStart(2, "0")}`;

    // 1. inbox first, so new instructions apply to everything below
    out.inbox = await processInbox();
    const { config: cfg } = await getConfig();

    // 2. broker state (the scan needs to know whether the market is open)
    const [account, clock, positions] = await Promise.all([A.getAccount(), A.getClock(), A.getPositions()]);

    // 3. news -> signals, rate-limited: market open, not the first 5 / last 15 minutes, at most 10 scans a day, 25+ minutes apart
    try { out.scan = await maybeScan({ isOpen: clock.is_open, etDate: et.date, etMin: et.minutes, weekday: et.weekday }, force.includes("scan")); }
    catch (e: any) { await log("error", `scan: ${e.message}`); out.scan = `error: ${e.message}`; }
    const ctx: Ctx = { cfg, clock, account, positions, etDate: et.date, etMin: et.minutes, equity: Number(account.equity) };

    // 4. trading
    // each stage is isolated: a failure in one must never stop exits, the equity record or the daily report
    try { out.monitor = await monitor(ctx); } catch (e: any) { await log("error", `monitor: ${e.message}`); out.monitor = `error: ${e.message}`; }
    // learning that must never get in the way of trading: check turned-down trades against what happened, and tune within bounds
    try { out.learn = { shadows: await resolveShadows(), tuned: await tuneParams() }; } catch (e: any) { await log("warn", `learning: ${e.message}`); }
    if (cfg.trading_paused === false) {
      try { out.decide = await decide(ctx); } catch (e: any) { await log("error", `decide: ${e.message}`); out.decide = `error: ${e.message}`; }
    } else out.decide = { note: "entries paused by instruction" };
    // refresh positions after any orders for the equity record
    const fresh = await A.getPositions().catch(() => positions);
    ctx.positions = fresh;
    const lastSnap = await q<any>("SELECT ts FROM equity_snapshots ORDER BY ts DESC LIMIT 1");
    const age = lastSnap.length ? Date.now() - new Date(lastSnap[0].ts).getTime() : Infinity;
    try { if (clock.is_open ? age > 4 * 60e3 : age > 55 * 60e3) await snapshotEquity(ctx); } catch (e: any) { await log("warn", `snapshot: ${e.message}`); }

    // 5. evening report: weekdays inside the pilot window, from 07:30 ET (6:00 pm IST, before the 8:00 pm IST open), once per day
    const weekday = !["Sat", "Sun"].includes(et.weekday);
    const inWindow = et.date >= PILOT_START && et.date <= PILOT_END;
    if (force.includes("report") || (weekday && inWindow && et.minutes >= hm(7, 30) && et.minutes < hm(15, 55))) {
      if (force.includes("report") || (await claim(`report:${et.date}`, null, "daily report"))) {
        try { out.report = await sendDailyReport(ctx, et.date); }
        catch (e: any) { await q("DELETE FROM job_runs WHERE key=$1", [`report:${et.date}`]); await log("error", `report: ${e.message}`); out.report = `error: ${e.message}`; }
      }
    }
    // closing report on the case's last day (18 Dec) and on the evening of an explicit PILOT_END; the system itself keeps running
    if ((et.date === CASE_WRAP_DATE || et.date === PILOT_END) && et.minutes >= hm(16, 30) && (await claim(`wrap:${et.date}`, null, "final report"))) {
      try { out.final = await sendDailyReport(ctx, et.date); } catch (e: any) { await q("DELETE FROM job_runs WHERE key=$1", [`wrap:${et.date}`]); await log("error", `final report: ${e.message}`); }
    }
  } catch (e: any) {
    await log("error", `tick: ${e.message}`);
    out.error = e.message;
  } finally {
    await q("DELETE FROM job_runs WHERE key='tick-lock'").catch(() => {});
  }
  return out;
}
