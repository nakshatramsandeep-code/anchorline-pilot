import * as A from "./alpaca";
import { q, log } from "./db";
import { Config } from "./config";
import { checkUrl } from "./news";
import { sectorOf, inUniverse } from "./universe";
import { etParts, hm } from "./time";

export const PILOT_START = process.env.PILOT_START || "2026-12-14";
export const PILOT_END = process.env.PILOT_END || "2026-12-18";

export type Ctx = {
  cfg: Config;
  clock: { is_open: boolean };
  account: A.Account;
  positions: A.Position[];
  etDate: string;
  etMin: number;
  equity: number;
};

// ---------- source trust (learning loop) ----------
const PRIORS: Record<string, [number, number]> = { "sec:8-K": [3, 2] };
export async function getSource(key: string) {
  const [a, b] = PRIORS[key] ?? [2, 2];
  await q("INSERT INTO sources(key, alpha, beta) VALUES ($1,$2,$3) ON CONFLICT (key) DO NOTHING", [key, a, b]);
  const r = await q<any>("SELECT * FROM sources WHERE key=$1", [key]);
  const s = r[0];
  return { ...s, trust: s.alpha / (s.alpha + s.beta) } as { key: string; alpha: number; beta: number; n: number; trust: number };
}

async function learn(t: any, retPct: number) {
  if (!t.source_key) return;
  await getSource(t.source_key);
  const win = retPct > 0.2, loss = retPct < -0.2;
  await q(
    `UPDATE sources SET alpha = alpha + $2, beta = beta + $3, n = n + 1, wins = wins + $4, losses = losses + $5, updated_at = now() WHERE key = $1`,
    [t.source_key, win ? 1 : loss ? 0 : 0.5, loss ? 1 : win ? 0 : 0.5, win ? 1 : 0, loss ? 1 : 0],
  );
}

// ---------- helpers ----------
async function tradingDaysHeld(entryDate: string | Date | null, today: string): Promise<number> {
  if (!entryDate) return 0;
  const e = typeof entryDate === "string" ? entryDate.slice(0, 10) : entryDate.toISOString().slice(0, 10);
  if (e >= today) return 0;
  const cal = await A.getCalendar(e, today);
  return cal.filter((d) => d.date > e && d.date <= today).length;
}

const isoDateET = (iso: string) => etParts(new Date(iso)).date;

async function liquidateRequested(): Promise<boolean> {
  const r = await q("SELECT 1 FROM job_runs WHERE key='liquidate_pending'");
  return r.length > 0;
}

// ---------- monitor: settle fills and manage exits ----------
export async function monitor(ctx: Ctx) {
  const trades = await q<any>("SELECT * FROM trades WHERE status IN ('entering','open','exiting') ORDER BY id");
  const out = { settled: 0, exits_requested: 0, closed: 0 };
  const liquidate = await liquidateRequested();
  const posMap = new Map(ctx.positions.map((p) => [p.symbol, p]));
  for (const t of trades) {
    try {
      if (t.status === "entering") { await settleEntry(t, ctx); out.settled++; }
      else if (t.status === "exiting") { if (await settleExit(t)) out.closed++; }
      else if (t.status === "open") {
        const reason = await exitReason(t, ctx, posMap.get(t.ticker), liquidate);
        if (reason === "__missing__") {
          await q("UPDATE trades SET status='closed', closed_at=now(), exit_reason='position no longer in account' WHERE id=$1", [t.id]);
        } else if (reason && ctx.clock.is_open) { if (await requestExit(t, reason, posMap.get(t.ticker))) out.exits_requested++; }
      }
    } catch (e: any) { await log("error", `monitor trade ${t.id} ${t.ticker}: ${e.message}`); }
  }
  if (liquidate) {
    const left = await q("SELECT 1 FROM trades WHERE status IN ('entering','open','exiting') LIMIT 1");
    if (!left.length) await q("DELETE FROM job_runs WHERE key='liquidate_pending'");
  }
  return out;
}

async function settleEntry(t: any, ctx: Ctx) {
  let order: A.Order | null = null;
  try { order = t.entry_order_id ? await A.getOrder(t.entry_order_id) : await A.getOrderByClientId(`anch-e-${t.signal_id}`); } catch (e: any) {
    if (e.status === 404) { await q("UPDATE trades SET status='failed', exit_reason='order never reached broker' WHERE id=$1", [t.id]); return; }
    throw e;
  }
  const filled = Number(order.filled_qty || 0);
  if (order.status === "filled" || (filled > 0 && ["canceled", "expired"].includes(order.status))) {
    await q(
      `UPDATE trades SET status='open', entry_order_id=$2, qty=$3, entry_price=$4, opened_at=$5, entry_date=$6 WHERE id=$1`,
      [t.id, order.id, filled, Number(order.filled_avg_price), order.filled_at, isoDateET(order.filled_at || new Date().toISOString())],
    );
  } else if (["canceled", "expired", "rejected"].includes(order.status)) {
    await q("UPDATE trades SET status='failed', exit_reason=$2 WHERE id=$1", [t.id, `entry order ${order.status}`]);
    await q("UPDATE signals SET status='new', status_reason='entry order failed, retry allowed' WHERE id=$1", [t.signal_id]);
  } else if (Date.now() - new Date(t.created_at).getTime() > 6 * 3600e3) {
    await A.cancelOrder(order.id);
  }
}

async function exitReason(t: any, ctx: Ctx, pos: A.Position | undefined, liquidate: boolean): Promise<string | null> {
  if (!pos) return "__missing__";
  if (t.exit_requested_at && t.exit_reason) return t.exit_reason; // retry a previously requested exit
  const price = Number(pos.current_price), entry = Number(t.entry_price);
  const ret = (price / entry - 1) * 100;
  const held = await tradingDaysHeld(t.entry_date, ctx.etDate);
  const cfg = ctx.cfg;
  if (liquidate) return "manual instruction: liquidate all positions";
  if (ctx.etDate > PILOT_END) return "pilot window over";
  if (ctx.etDate === PILOT_END && ctx.etMin >= hm(15, 15)) return "pilot ends today: flatten before the close";
  if (held >= cfg.max_hold_days) return `deadline: ${held} trading days held (limit ${cfg.max_hold_days})`;
  if (ret <= -cfg.stop_loss_pct) return `stop loss hit (${ret.toFixed(2)}% vs -${cfg.stop_loss_pct}%)`;
  if (ret >= cfg.take_profit_pct) return `take profit hit (${ret.toFixed(2)}% vs +${cfg.take_profit_pct}%)`;
  if (held >= cfg.force_close_after_days && ctx.etMin >= hm(15, 0)) return `time stop: day ${held} of max ${cfg.max_hold_days}, closing before the deadline`;
  if (Number(pos.market_value) > (cfg.max_position_pct / 100) * ctx.equity) return `position above ${cfg.max_position_pct}% cap`;
  const adverse = await q<any>(
    `SELECT s.id, s.rationale FROM signals s JOIN news_items n ON n.id = s.news_id
     WHERE s.ticker=$1 AND s.direction='bearish' AND s.confidence >= 0.65 AND s.materiality >= 5
       AND s.status='new' AND n.published_at > $2 LIMIT 1`,
    [t.ticker, t.opened_at ?? t.created_at],
  );
  if (adverse.length) { await q("UPDATE signals SET status='used', status_reason='triggered exit' WHERE id=$1", [adverse[0].id]); return `adverse news: ${adverse[0].rationale}`; }
  if (cfg.banned_tickers.includes(t.ticker) || cfg.banned_sectors.includes(sectorOf(t.ticker))) return "ticker/sector banned by new instruction";
  return null;
}

async function requestExit(t: any, reason: string, pos: A.Position | undefined): Promise<boolean> {
  const attempt = (t.exit_attempt ?? 0) + 1;
  // Mark intent first so a crash can never lead to a duplicate (short-creating) sell.
  const upd = await q(
    "UPDATE trades SET status='exiting', exit_reason=$2, exit_requested_at=now(), exit_attempt=$3 WHERE id=$1 AND status='open' RETURNING id",
    [t.id, reason.slice(0, 300), attempt],
  );
  if (!upd.length) return false;
  const held = pos ? Math.floor(Number(pos.qty)) : t.qty;
  const qty = Math.min(t.qty, held);
  if (qty < 1) { await q("UPDATE trades SET status='open' WHERE id=$1", [t.id]); return false; }
  const open = (await A.getOrders("open", 100)).filter((o) => o.symbol === t.ticker && o.side === "sell");
  for (const o of open) await A.cancelOrder(o.id);
  const cid = `anch-x-${t.id}-${attempt}`;
  try {
    const o = await A.submitOrder({ symbol: t.ticker, qty, side: "sell", client_order_id: cid });
    await q("UPDATE trades SET exit_order_id=$2 WHERE id=$1", [t.id, o.id]);
  } catch (e: any) {
    if (e.status === 422 || e.status === 403) {
      try { const o = await A.getOrderByClientId(cid); await q("UPDATE trades SET exit_order_id=$2 WHERE id=$1", [t.id, o.id]); return true; } catch {}
    }
    await q("UPDATE trades SET status='open' WHERE id=$1", [t.id]);
    throw e;
  }
  await new Promise((r) => setTimeout(r, 1500));
  const fresh = (await q<any>("SELECT * FROM trades WHERE id=$1", [t.id]))[0];
  await settleExit(fresh).catch(() => {});
  return true;
}

async function settleExit(t: any): Promise<boolean> {
  let order: A.Order;
  try { order = t.exit_order_id ? await A.getOrder(t.exit_order_id) : await A.getOrderByClientId(`anch-x-${t.id}-${t.exit_attempt}`); }
  catch (e: any) { if (e.status === 404) { await q("UPDATE trades SET status='open' WHERE id=$1", [t.id]); return false; } throw e; }
  if (order.status === "filled") {
    const px = Number(order.filled_avg_price);
    const pnl = (px - t.entry_price) * t.qty, ret = (px / t.entry_price - 1) * 100;
    await q("UPDATE trades SET status='closed', exit_order_id=$2, exit_price=$3, closed_at=$4, pnl=$5, ret_pct=$6 WHERE id=$1",
      [t.id, order.id, px, order.filled_at, pnl, ret]);
    await learn(t, ret);
    return true;
  }
  if (["canceled", "expired", "rejected"].includes(order.status)) {
    await q("UPDATE trades SET status='open' WHERE id=$1", [t.id]); // exit_requested_at stays set -> retried next tick
  }
  return false;
}

// ---------- decide: turn signals into trades, with every guardrail in code ----------
type Gate = { ok: true } | { ok: false; reason: string; permanent: boolean };

export async function decide(ctx: Ctx) {
  const cfg = ctx.cfg;
  const res = { considered: 0, traded: 0, rejected: 0, deferred: 0, note: "" };
  if (cfg.trading_paused) { res.note = "entries paused by instruction"; return res; }
  if (!ctx.clock.is_open) { res.note = "market closed"; return res; }
  if (ctx.etDate < PILOT_START || ctx.etDate > PILOT_END) { res.note = "outside pilot window"; return res; }
  if (ctx.etMin < hm(9, 35)) { res.note = "waiting for the opening volatility to settle (09:35 ET)"; return res; }
  const cutoff = ctx.etDate === PILOT_END ? hm(14, 30) : hm(15, 30);
  if (ctx.etMin >= cutoff) { res.note = "too close to the close for new entries"; return res; }
  if (ctx.account.trading_blocked) { res.note = "account trading blocked"; return res; }

  await q("UPDATE signals SET status='expired', status_reason='news older than 30h' WHERE status='new' AND news_id IN (SELECT id FROM news_items WHERE published_at < now() - interval '30 hours')");
  const cands = await q<any>(
    `SELECT s.*, n.url, n.headline, n.source_key, n.published_at FROM signals s JOIN news_items n ON n.id = s.news_id
     WHERE s.status='new' AND s.direction='bullish' ORDER BY s.confidence DESC, s.materiality DESC LIMIT 25`,
  );
  if (!cands.length) { res.note = "no pending bullish signals"; return res; }

  const [{ c: todayCount }] = await q<{ c: string }>(
    "SELECT count(*)::text c FROM trades WHERE status <> 'failed' AND (created_at AT TIME ZONE 'America/New_York')::date = $1::date", [ctx.etDate]);
  let tradesToday = Number(todayCount);
  const openTrades = await q<any>("SELECT ticker, qty, entry_price FROM trades WHERE status IN ('entering','open','exiting')");
  let openCount = openTrades.length;
  let cash = Number(ctx.account.cash);
  let gross = ctx.positions.reduce((s, p) => s + Math.abs(Number(p.market_value)), 0);
  const heldSymbols = new Set([...ctx.positions.map((p) => p.symbol), ...openTrades.map((t) => t.ticker)]);

  // rank by confidence x materiality x source trust
  const ranked: any[] = [];
  for (const s of cands) { const src = await getSource(s.source_key); ranked.push({ ...s, trust: src.trust, srcN: src.n, score: s.confidence * (s.materiality / 10) * (0.5 + src.trust) }); }
  ranked.sort((a, b) => b.score - a.score);
  const snaps = await A.getSnapshots([...new Set(ranked.slice(0, 15).map((s) => s.ticker))]);

  for (const s of ranked.slice(0, 15)) {
    res.considered++;
    const verdict = await gate(s, cfg, snaps[s.ticker], heldSymbols);
    if (!verdict.ok) {
      if (verdict.permanent) {
        await q("UPDATE signals SET status='rejected', status_reason=$2 WHERE id=$1", [s.id, verdict.reason]);
        await q("INSERT INTO decisions(ticker, signal_id, outcome, reason) VALUES ($1,$2,'rejected',$3)", [s.ticker, s.id, verdict.reason]);
        res.rejected++;
      } else res.deferred++;
      continue;
    }
    // capacity checks (deferred, not permanent)
    if (tradesToday >= cfg.max_new_trades_per_day) { res.deferred++; res.note = "daily trade limit reached"; break; }
    if (openCount >= cfg.max_open_positions) { res.deferred++; res.note = "max open positions reached"; break; }
    const snap = snaps[s.ticker]!;
    const px = snap.latestQuote?.ap || snap.latestTrade!.p;
    const scale = Math.min(1, Math.max(0.25, (0.4 + 0.6 * s.confidence) * (0.5 + s.trust)));
    let value = (cfg.target_position_pct / 100) * ctx.equity * scale;
    value = Math.min(value, (cfg.max_position_pct / 100) * ctx.equity * 0.95);
    const maxByCash = cash - (cfg.cash_buffer_pct / 100) * ctx.equity;
    const maxByGross = (cfg.max_gross_exposure_pct / 100) * ctx.equity - gross;
    value = Math.min(value, maxByCash, maxByGross);
    const qty = Math.floor(value / px);
    if (qty < 1) { res.deferred++; res.note = "not enough free cash / exposure room"; continue; }

    const notional = qty * px;
    const ins = await q<{ id: number }>(
      `INSERT INTO trades(signal_id, ticker, status, qty, size_value, source_key, source_url, headline, event_type, reason, confidence, trust_at_entry)
       VALUES ($1,$2,'entering',$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
      [s.id, s.ticker, qty, notional, s.source_key, s.url, s.headline, s.event_type, s.rationale, s.confidence, s.trust],
    );
    const tradeId = ins[0].id;
    await q("UPDATE signals SET status='traded', status_reason=$2 WHERE id=$1", [s.id, `trade #${tradeId}`]);
    try {
      let order: A.Order;
      try { order = await A.submitOrder({ symbol: s.ticker, qty, side: "buy", client_order_id: `anch-e-${s.id}` }); }
      catch (e: any) { if (e.status === 422) order = await A.getOrderByClientId(`anch-e-${s.id}`); else throw e; }
      await q("UPDATE trades SET entry_order_id=$2 WHERE id=$1", [tradeId, order.id]);
      await q("INSERT INTO decisions(ticker, signal_id, outcome, reason) VALUES ($1,$2,'traded',$3)", [s.ticker, s.id,
        `BUY ${qty} ${s.ticker} (~$${notional.toFixed(0)}, ${((notional / ctx.equity) * 100).toFixed(1)}% of portfolio): ${s.rationale}`]);
      tradesToday++; openCount++; cash -= notional; gross += notional; heldSymbols.add(s.ticker); res.traded++;
      await new Promise((r) => setTimeout(r, 1500));
      const fresh = (await q<any>("SELECT * FROM trades WHERE id=$1", [tradeId]))[0];
      await settleEntry(fresh, ctx).catch(() => {});
    } catch (e: any) {
      await q("UPDATE trades SET status='failed', exit_reason=$2 WHERE id=$1", [tradeId, `order error: ${e.message}`.slice(0, 200)]);
      await q("UPDATE signals SET status='new', status_reason='order error, retry allowed' WHERE id=$1", [s.id]);
      await log("error", `order ${s.ticker}: ${e.message}`);
    }
  }
  return res;
}

async function gate(s: any, cfg: Config, snap: A.Snapshot | undefined, held: Set<string>): Promise<Gate> {
  const bad = (reason: string, permanent = true): Gate => ({ ok: false, reason, permanent });
  if (!inUniverse(s.ticker)) return bad("ticker not in the approved liquid-stock universe");
  if (cfg.banned_tickers.includes(s.ticker)) return bad(`${s.ticker} is banned by instruction`);
  const sector = sectorOf(s.ticker);
  if (cfg.banned_sectors.includes(sector)) return bad(`${sector} sector is banned by instruction`);
  if (cfg.allowed_sectors && !cfg.allowed_sectors.includes(sector)) return bad(`${sector} is outside the allowed sectors`);
  if (s.confidence < cfg.min_confidence) return bad(`confidence ${s.confidence.toFixed(2)} below minimum ${cfg.min_confidence}`);
  if (s.materiality < cfg.min_materiality) return bad(`materiality ${s.materiality}/10 below minimum ${cfg.min_materiality}`);
  if (s.srcN >= 5 && s.trust < 0.3) return bad(`source ${s.source_key} has low learned trust (${s.trust.toFixed(2)} after ${s.srcN} trades)`);
  if (held.has(s.ticker)) return bad(`already holding ${s.ticker}`);
  if (!snap?.latestTrade?.p) return bad("no price data available", false);
  const price = snap.latestTrade.p;
  if (price < 5) return bad(`price $${price} below $5 minimum`);
  const bid = snap.latestQuote?.bp, ask = snap.latestQuote?.ap;
  if (bid && ask && ask > 0 && (ask - bid) / ask > 0.01) return bad(`bid/ask spread too wide (${(((ask - bid) / ask) * 100).toFixed(2)}%)`, false);
  const prev = snap.prevDailyBar?.c;
  if (prev) {
    const move = (price / prev - 1) * 100;
    if (move > cfg.max_prior_move_pct) return bad(`already up ${move.toFixed(1)}% today, news likely priced in`);
    if (move < -6) return bad(`down ${move.toFixed(1)}% today, price action contradicts the signal`);
  }
  const chk = await checkUrl(s.url);
  await q("UPDATE news_items SET url_status=$2, url_checked_at=now() WHERE id=$1", [s.news_id, chk.status]);
  if (!chk.ok) return bad(`source link did not open (HTTP ${chk.status}); no trade without a verifiable source`);
  return { ok: true };
}

export async function snapshotEquity(ctx: Ctx) {
  const pv = ctx.positions.reduce((s, p) => s + Number(p.market_value), 0);
  await q("INSERT INTO equity_snapshots(equity, cash, positions_value) VALUES ($1,$2,$3)", [ctx.equity, Number(ctx.account.cash), pv]);
}
