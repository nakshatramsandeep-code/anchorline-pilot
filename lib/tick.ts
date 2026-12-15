import * as A from "./alpaca";
import { claim, ensureSchema, log, q } from "./db";
import { getConfig } from "./config";
import { ingestNews } from "./news";
import { analyzeNews } from "./analyze";
import { Ctx, decide, monitor, snapshotEquity, PILOT_END, PILOT_START } from "./engine";
import { processInbox } from "./email";
import { sendDailyReport } from "./report";
import { etParts, hm } from "./time";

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

    // 2. news -> signals
    out.ingest = await ingestNews();
    out.analyze = await analyzeNews();

    // 3. broker state
    const [account, clock, positions] = await Promise.all([A.getAccount(), A.getClock(), A.getPositions()]);
    const ctx: Ctx = { cfg, clock, account, positions, etDate: et.date, etMin: et.minutes, equity: Number(account.equity) };

    // 4. trading
    out.monitor = await monitor(ctx);
    if (cfg.trading_paused === false) out.decide = await decide(ctx);
    else out.decide = { note: "entries paused by instruction" };
    // refresh positions after any orders for the equity record
    const fresh = await A.getPositions().catch(() => positions);
    ctx.positions = fresh;
    const lastSnap = await q<any>("SELECT ts FROM equity_snapshots ORDER BY ts DESC LIMIT 1");
    const age = lastSnap.length ? Date.now() - new Date(lastSnap[0].ts).getTime() : Infinity;
    if (clock.is_open ? age > 4 * 60e3 : age > 55 * 60e3) await snapshotEquity(ctx);

    // 5. evening report: weekdays inside the pilot window, from 07:30 ET (6:00 pm IST, before the 8:00 pm IST open), once per day
    const weekday = !["Sat", "Sun"].includes(et.weekday);
    const inWindow = et.date >= PILOT_START && et.date <= PILOT_END;
    if (force.includes("report") || (weekday && inWindow && et.minutes >= hm(7, 30) && et.minutes < hm(15, 55))) {
      if (force.includes("report") || (await claim(`report:${et.date}`, null, "daily report"))) {
        try { out.report = await sendDailyReport(ctx, et.date); }
        catch (e: any) { await q("DELETE FROM job_runs WHERE key=$1", [`report:${et.date}`]); await log("error", `report: ${e.message}`); out.report = `error: ${e.message}`; }
      }
    }
    // closing wrap-up the evening the pilot ends
    if (et.date === PILOT_END && et.minutes >= hm(16, 30) && (await claim(`wrap:${et.date}`, null, "final report"))) {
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
