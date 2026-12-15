// Live account numbers straight from Alpaca (no database lag), cached for a few seconds so many viewers don't flood the API.
import * as A from "./alpaca";
import { q } from "./db";

export type LivePos = { symbol: string; qty: number; avg: number; price: number; cost: number; value: number; pl: number; plPct: number; dayPl: number };
export type Live = {
  ok: boolean; at: string;
  equity: number;      // whole account: cash + holdings
  cash: number;
  invested: number;    // what the open positions cost
  value: number;       // what the open positions are worth right now
  unreal: number;      // value - invested
  unrealPct: number;   // unreal as % of invested
  dayPl: number;       // today's change on the holdings
  pos: Record<string, LivePos>;
};

const START = 100000;
let cache: { at: number; v: Live } | null = null;

export async function getLive(): Promise<Live> {
  if (cache && Date.now() - cache.at < 4000) return cache.v;
  try {
    const [acct, positions] = await Promise.all([A.getAccount(), A.getPositions()]);
    const pos: Record<string, LivePos> = {};
    for (const p of positions) {
      const qty = Number(p.qty), value = Number(p.market_value);
      const cost = Number(p.cost_basis ?? Number(p.avg_entry_price) * qty);
      pos[p.symbol] = { symbol: p.symbol, qty, avg: Number(p.avg_entry_price), price: Number(p.current_price), cost, value, pl: value - cost, plPct: cost ? (value / cost - 1) * 100 : 0, dayPl: Number(p.unrealized_intraday_pl ?? 0) };
    }
    const all = Object.values(pos);
    const invested = all.reduce((s, p) => s + p.cost, 0), value = all.reduce((s, p) => s + p.value, 0);
    const v: Live = {
      ok: true, at: new Date().toISOString(), equity: Number(acct.equity), cash: Number(acct.cash), invested, value,
      unreal: value - invested, unrealPct: invested ? (value / invested - 1) * 100 : 0, dayPl: all.reduce((s, p) => s + p.dayPl, 0), pos,
    };
    cache = { at: Date.now(), v };
    return v;
  } catch {
    // Alpaca unreachable: fall back to the last recorded snapshot so the page still renders.
    try {
      const r = await q<any>("SELECT ts, equity, cash, positions_value, invested FROM equity_snapshots ORDER BY ts DESC LIMIT 1");
      const s = r[0];
      const value = Number(s?.positions_value ?? 0), invested = Number(s?.invested ?? value);
      return { ok: false, at: s ? new Date(s.ts).toISOString() : new Date().toISOString(), equity: Number(s?.equity ?? START), cash: Number(s?.cash ?? START), invested, value, unreal: value - invested, unrealPct: invested ? (value / invested - 1) * 100 : 0, dayPl: 0, pos: {} };
    } catch {
      return { ok: false, at: new Date().toISOString(), equity: START, cash: START, invested: 0, value: 0, unreal: 0, unrealPct: 0, dayPl: 0, pos: {} };
    }
  }
}
