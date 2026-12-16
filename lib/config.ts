import { q } from "./db";
import { SECTORS } from "./universe";

export type Config = {
  max_position_pct: number;      // hard cap per stock, % of portfolio equity (committee rule: 10)
  target_position_pct: number;   // normal max entry size (leaves room for price drift under the cap)
  cash_buffer_pct: number;       // cash that must remain after any buy
  max_gross_exposure_pct: number;
  max_hold_days: number;         // committee rule: sell within 3 trading days
  force_close_after_days: number;// start forcing exits after this many trading days (buffer before the deadline)
  stop_loss_pct: number;
  take_profit_pct: number;
  atr_stop_mult: number;         // stop distance = this x the stock's daily ATR% (limited by stop_loss_pct, the ceiling)
  atr_target_mult: number;       // target distance = this x ATR% (limited by take_profit_pct, the ceiling)
  risk_per_trade_pct: number;    // max loss if the stop is hit, % of portfolio
  trail_after_r: number;         // move the stop to breakeven after a gain of this many stop-distances
  trend_gate_pct: number;        // reject a stock trading more than this % below its 50-day average
  max_sector_pct: number;        // most of the portfolio that may sit in one sector
  max_heat_pct: number;          // total loss if every open stop were hit, % of portfolio
  no_follow_through_exit: boolean; // cut a trade early when the news thesis is not playing out after a day
  min_confidence: number;
  min_materiality: number;
  max_prior_move_pct: number;    // skip if the stock already moved this much today (news likely priced in)
  max_new_trades_per_day: number;
  max_open_positions: number;
  trading_paused: boolean;
  banned_tickers: string[];
  banned_sectors: string[];
  allowed_sectors: string[] | null;
};

export const DEFAULT_CONFIG: Config = {
  max_position_pct: 10,
  target_position_pct: 8,
  cash_buffer_pct: 5,
  max_gross_exposure_pct: 90,
  max_hold_days: 3,
  force_close_after_days: 2,
  stop_loss_pct: 3,
  take_profit_pct: 6,
  atr_stop_mult: 1.5,
  atr_target_mult: 2.5,
  risk_per_trade_pct: 0.3,
  trail_after_r: 1,
  trend_gate_pct: 5,
  max_sector_pct: 30,
  max_heat_pct: 3,
  no_follow_through_exit: true,
  min_confidence: 0.6,
  min_materiality: 5,
  max_prior_move_pct: 4,
  max_new_trades_per_day: 8,
  max_open_positions: 12,
  trading_paused: false,
  banned_tickers: [],
  banned_sectors: [],
  allowed_sectors: null,
};

// Hard limits nobody can raise by email (committee rules + safety).
export const HARD = { max_position_pct: 10, max_hold_days: 3 };

export async function getConfig(): Promise<{ id: number; config: Config }> {
  const rows = await q<{ id: number; config: Partial<Config> }>("SELECT id, config FROM config_versions ORDER BY id DESC LIMIT 1");
  if (!rows.length) {
    const r = await q<{ id: number }>("INSERT INTO config_versions(source, note, config) VALUES ('default','Initial pilot rules',$1) RETURNING id", [JSON.stringify(DEFAULT_CONFIG)]);
    return { id: r[0].id, config: { ...DEFAULT_CONFIG } };
  }
  return { id: rows[0].id, config: { ...DEFAULT_CONFIG, ...rows[0].config } };
}

export async function saveConfig(config: Config, source: string, note: string): Promise<number> {
  const r = await q<{ id: number }>("INSERT INTO config_versions(source, note, config) VALUES ($1,$2,$3) RETURNING id", [source, note, JSON.stringify(config)]);
  return r[0].id;
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const upper = (a: unknown) => (Array.isArray(a) ? a.map((x) => String(x).toUpperCase().trim()).filter(Boolean) : []);
const sectorNames = (a: unknown) => {
  if (!Array.isArray(a)) return [];
  const out: string[] = [];
  for (const s of a) {
    const m = SECTORS.find((x) => x.toLowerCase() === String(s).toLowerCase().trim() || x.toLowerCase().startsWith(String(s).toLowerCase().trim()));
    if (m) out.push(m);
  }
  return out;
};

// Apply a parsed set of requested changes to the config, clamped to the hard limits.
// Returns the new config, human-readable change lines, and notes about anything limited or refused.
export function applyChanges(cfg: Config, ch: Record<string, any>): { next: Config; applied: string[]; limited: string[] } {
  const next: Config = { ...cfg, banned_tickers: [...cfg.banned_tickers], banned_sectors: [...cfg.banned_sectors] };
  const applied: string[] = [];
  const limited: string[] = [];
  const setNum = (key: keyof Config, v: unknown, lo: number, hi: number, label: string, int = false) => {
    let n = num(v);
    if (n == null) return;
    if (int) n = Math.round(n);
    const c = clamp(n, lo, hi);
    if (c !== n) limited.push(`${label}: requested ${n}, limited to ${c} (allowed range ${lo}–${hi})`);
    (next as any)[key] = c;
    if (c !== (cfg as any)[key]) applied.push(`${label}: ${(cfg as any)[key]} → ${c}`);
  };

  if (num(ch.max_position_pct) != null) {
    const req = ch.max_position_pct as number;
    setNum("max_position_pct", req, 1, HARD.max_position_pct, "Max position size (% of portfolio)");
    next.target_position_pct = Math.round(Math.min(next.target_position_pct, Math.max(0.5, next.max_position_pct * 0.8)) * 100) / 100;
    if (next.target_position_pct !== cfg.target_position_pct) applied.push(`Normal entry size: ${cfg.target_position_pct}% → ${next.target_position_pct}%`);
  }
  setNum("max_hold_days", ch.max_hold_days, 1, HARD.max_hold_days, "Max holding period (trading days)", true);
  if (next.max_hold_days !== cfg.max_hold_days) {
    next.force_close_after_days = Math.max(1, next.max_hold_days - 1);
    if (next.force_close_after_days !== cfg.force_close_after_days) applied.push(`Forced exit starts after day ${next.force_close_after_days}`);
  }
  setNum("stop_loss_pct", ch.stop_loss_pct, 0.5, 10, "Stop loss %");
  setNum("take_profit_pct", ch.take_profit_pct, 0.5, 20, "Take profit %");
  setNum("min_confidence", ch.min_confidence, 0.3, 0.95, "Minimum signal confidence");
  setNum("max_new_trades_per_day", ch.max_new_trades_per_day, 0, 30, "Max new trades per day", true);
  setNum("max_open_positions", ch.max_open_positions, 1, 20, "Max open positions", true);
  setNum("cash_buffer_pct", ch.cash_buffer_pct, 1, 50, "Cash buffer %");

  if (typeof ch.trading_paused === "boolean" && ch.trading_paused !== cfg.trading_paused) {
    next.trading_paused = ch.trading_paused;
    applied.push(ch.trading_paused ? "New entries PAUSED (existing positions still managed and exited)" : "New entries RESUMED");
  }
  const ban = upper(ch.banned_tickers);
  if (ban.length) { next.banned_tickers = [...new Set([...next.banned_tickers, ...ban])]; applied.push(`Banned tickers added: ${ban.join(", ")}`); }
  const unban = upper(ch.unban_tickers);
  if (unban.length) { next.banned_tickers = next.banned_tickers.filter((t) => !unban.includes(t)); applied.push(`Tickers un-banned: ${unban.join(", ")}`); }
  const bs = sectorNames(ch.banned_sectors);
  if (bs.length) { next.banned_sectors = [...new Set([...next.banned_sectors, ...bs])]; applied.push(`Banned sectors added: ${bs.join(", ")}`); }
  const ubs = sectorNames(ch.unban_sectors);
  if (ubs.length) { next.banned_sectors = next.banned_sectors.filter((s) => !ubs.includes(s)); applied.push(`Sectors un-banned: ${ubs.join(", ")}`); }
  if (Array.isArray(ch.allowed_sectors)) {
    const as = sectorNames(ch.allowed_sectors);
    next.allowed_sectors = as.length ? as : null;
    applied.push(as.length ? `Trade ONLY these sectors: ${as.join(", ")}` : "Sector restriction removed (all sectors allowed)");
  }
  return { next, applied, limited };
}

export function describeConfig(c: Config): string[] {
  return [
    `Max position: ${c.max_position_pct}% of portfolio (normal entry up to ${c.target_position_pct}%)`,
    `Max holding: ${c.max_hold_days} trading days (forced exits from day ${c.force_close_after_days})`,
    `Stop loss ${c.atr_stop_mult}x the stock's daily volatility (ATR), at most ${c.stop_loss_pct}%; take profit ${c.atr_target_mult}x ATR, at most ${c.take_profit_pct}%`,
    `Stop moves to breakeven after a gain of ${c.trail_after_r}x the stop distance, then trails the high; risk per trade at most ${c.risk_per_trade_pct}% of portfolio; protective orders are placed at the broker`,
    `Portfolio risk: at most ${c.max_sector_pct}% in one sector, and all open stops together risk at most ${c.max_heat_pct}% of the portfolio; stocks more than ${c.trend_gate_pct}% below their 50-day average are skipped${c.no_follow_through_exit ? "; trades with no follow-through after a day are cut early" : ""}`,
    `Min confidence ${c.min_confidence}, max ${c.max_new_trades_per_day} new trades/day, max ${c.max_open_positions} open positions`,
    `Cash buffer ${c.cash_buffer_pct}%`,
    c.trading_paused ? "New entries: PAUSED" : "New entries: active",
    c.banned_tickers.length ? `Banned tickers: ${c.banned_tickers.join(", ")}` : "Banned tickers: none",
    c.banned_sectors.length ? `Banned sectors: ${c.banned_sectors.join(", ")}` : "Banned sectors: none",
    c.allowed_sectors ? `Allowed sectors only: ${c.allowed_sectors.join(", ")}` : "Allowed sectors: all",
  ];
}
