import { q, ensureSchema } from "./db";
import { getConfig } from "./config";

export const START_EQUITY = 100000;

export async function overview() {
  await ensureSchema();
  const snaps = await q<any>("SELECT ts, equity, cash, positions_value FROM equity_snapshots ORDER BY ts");
  const latest = snaps[snaps.length - 1];
  const equity = latest ? Number(latest.equity) : START_EQUITY;
  const series: { ts: string; v: number; inv: number }[] = [];
  const step = Math.max(1, Math.ceil(snaps.length / 300));
  snaps.forEach((s, i) => { if (i % step === 0 || i === snaps.length - 1) series.push({ ts: new Date(s.ts).toISOString(), v: Number(s.equity), inv: Number(s.positions_value || 0) }); });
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

export async function scansLog() { return q<any>("SELECT * FROM scans ORDER BY id DESC LIMIT 14"); }
export async function sourcesTable() { return q<any>("SELECT * FROM sources ORDER BY n DESC, key"); }
export async function decisionsLog(n = 40) { return q<any>("SELECT * FROM decisions ORDER BY id DESC LIMIT $1", [n]); }
export async function emailsLog(n = 30) { return q<any>("SELECT id, direction, ts, from_addr, subject, classification, action_taken FROM emails ORDER BY id DESC LIMIT $1", [n]); }
export async function configHistory() { return q<any>("SELECT id, created_at, source, note FROM config_versions ORDER BY id DESC LIMIT 15"); }
export async function recentErrors() { return q<any>("SELECT ts, msg FROM run_log WHERE level='error' ORDER BY id DESC LIMIT 8"); }
export async function families() { return q<any>("SELECT * FROM families ORDER BY id"); }
export async function family(id: number) { const r = await q<any>("SELECT * FROM families WHERE id=$1", [id]); return r[0] as any; }

export async function headerStats() {
  try {
    const eq = await q<any>("SELECT ts, equity, cash FROM equity_snapshots ORDER BY ts DESC LIMIT 1");
    const t = await q<any>("SELECT count(*) FILTER (WHERE status='closed')::int closed, count(*) FILTER (WHERE status IN ('entering','open','exiting'))::int open FROM trades");
    const equity = eq.length ? Number(eq[0].equity) : START_EQUITY;
    return { equity, cash: eq.length ? Number(eq[0].cash) : START_EQUITY, ret: (equity / START_EQUITY - 1) * 100, closed: t[0].closed as number, open: t[0].open as number, ts: eq.length ? new Date(eq[0].ts).toISOString() : null };
  } catch { return { equity: START_EQUITY, cash: START_EQUITY, ret: 0, closed: 0, open: 0, ts: null }; }
}
export async function tradeById(id: number) {
  const r = await q<any>(
    `SELECT t.*, n.published_at AS news_published_at, n.source_name, n.summary AS news_summary, s.materiality, s.horizon_days
     FROM trades t LEFT JOIN signals s ON s.id = t.signal_id LEFT JOIN news_items n ON n.id = s.news_id WHERE t.id=$1`, [id]);
  return r[0] as any;
}
export async function tradesForTicker(t: string) { return q<any>("SELECT * FROM trades WHERE ticker=$1 AND status <> 'failed' ORDER BY id DESC", [t]); }
export async function newsForTicker(t: string, n = 12) {
  return q<any>(
    `SELECT n.id, n.headline, n.url, n.published_at, n.source_name, s.direction, s.confidence, s.materiality, s.status, s.status_reason
     FROM news_items n LEFT JOIN signals s ON s.news_id = n.id AND s.ticker = $1 WHERE $1 = ANY(n.tickers) ORDER BY n.published_at DESC LIMIT $2`, [t, n]);
}
export async function tradedTickers() { return q<any>("SELECT DISTINCT ticker FROM trades WHERE status <> 'failed' ORDER BY ticker"); }
export async function watchTickers(n = 10) {
  return q<any>(
    `SELECT ticker, max(confidence)::float conf, count(*)::int n, max(created_at) last FROM signals
     WHERE created_at > now() - interval '48 hours' AND direction='bullish' GROUP BY ticker ORDER BY max(confidence) DESC LIMIT $1`, [n]);
}
export async function tickerStats() {
  return q<any>(
    `SELECT ticker, count(*)::int trades, count(*) FILTER (WHERE status='closed')::int closed,
            coalesce(sum(pnl),0)::float pnl, count(*) FILTER (WHERE status IN ('entering','open','exiting'))::int open
     FROM trades WHERE status <> 'failed' GROUP BY ticker ORDER BY max(id) DESC`);
}
