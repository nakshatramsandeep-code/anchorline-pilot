import { q, ensureSchema } from "./db";
import { getConfig } from "./config";

export const START_EQUITY = 100000;

export async function overview() {
  await ensureSchema();
  const snaps = await q<any>("SELECT ts, equity, cash, positions_value FROM equity_snapshots ORDER BY ts");
  const latest = snaps[snaps.length - 1];
  const equity = latest ? Number(latest.equity) : START_EQUITY;
  const series: { ts: string; v: number }[] = [];
  const step = Math.max(1, Math.ceil(snaps.length / 300));
  snaps.forEach((s, i) => { if (i % step === 0 || i === snaps.length - 1) series.push({ ts: new Date(s.ts).toISOString(), v: Number(s.equity) }); });
  const trades = await q<any>("SELECT * FROM trades WHERE status <> 'failed' ORDER BY id DESC");
  const closed = trades.filter((t) => t.status === "closed");
  const open = trades.filter((t) => ["entering", "open", "exiting"].includes(t.status));
  const wins = closed.filter((t) => t.pnl > 0).length;
  const realised = closed.reduce((s, t) => s + Number(t.pnl || 0), 0);
  const cfg = await getConfig();
  return {
    equity, cash: latest ? Number(latest.cash) : START_EQUITY, positionsValue: latest ? Number(latest.positions_value) : 0,
    lastUpdate: latest ? new Date(latest.ts).toISOString() : undefined, series, trades, closed, open, wins, realised, cfg,
    ret: (equity / START_EQUITY - 1) * 100,
  };
}

export async function costs() {
  const daily = await q<any>(
    `SELECT (ts AT TIME ZONE 'America/New_York')::date d, count(*)::int calls, sum(in_tokens)::int tin, sum(out_tokens)::int tout, sum(cost_usd) cost
     FROM llm_calls GROUP BY 1 ORDER BY 1 DESC LIMIT 10`);
  const [t] = await q<any>("SELECT coalesce(sum(cost_usd),0) c FROM llm_calls");
  return { daily, total: Number(t.c) };
}

export async function sourcesTable() { return q<any>("SELECT * FROM sources ORDER BY n DESC, key"); }
export async function decisionsLog(n = 40) { return q<any>("SELECT * FROM decisions ORDER BY id DESC LIMIT $1", [n]); }
export async function emailsLog(n = 30) { return q<any>("SELECT id, direction, ts, from_addr, subject, classification, action_taken FROM emails ORDER BY id DESC LIMIT $1", [n]); }
export async function configHistory() { return q<any>("SELECT id, created_at, source, note FROM config_versions ORDER BY id DESC LIMIT 15"); }
export async function recentErrors() { return q<any>("SELECT ts, msg FROM run_log WHERE level='error' ORDER BY id DESC LIMIT 8"); }
export async function families() { return q<any>("SELECT * FROM families ORDER BY id"); }
export async function family(id: number) { const r = await q<any>("SELECT * FROM families WHERE id=$1", [id]); return r[0] as any; }
