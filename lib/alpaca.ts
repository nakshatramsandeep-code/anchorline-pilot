// Alpaca PAPER trading client. Refuses to run against anything but the paper endpoint.
function base(): string {
  const raw = (process.env.ALPACA_BASE_URL || "https://paper-api.alpaca.markets").replace(/\/+$/, "").replace(/\/v2$/, "");
  if (raw !== "https://paper-api.alpaca.markets") throw new Error("Refusing to run: ALPACA_BASE_URL is not the Alpaca PAPER endpoint");
  return raw;
}
const DATA = "https://data.alpaca.markets";

function headers() {
  const id = process.env.ALPACA_KEY_ID, secret = process.env.ALPACA_SECRET_KEY;
  if (!id || !secret) throw new Error("Alpaca keys not set");
  return { "APCA-API-KEY-ID": id, "APCA-API-SECRET-KEY": secret, "Content-Type": "application/json" };
}

async function call<T>(url: string, init: RequestInit = {}, okEmpty = false): Promise<T> {
  let lastErr: any;
  for (let i = 0; i < 3; i++) {
    try {
      const res = await fetch(url, { ...init, headers: { ...headers(), ...(init.headers || {}) }, cache: "no-store", signal: AbortSignal.timeout(20000) });
      if (res.status === 204) return undefined as T;
      const text = await res.text();
      if (res.status === 429 || res.status >= 500) { lastErr = new Error(`Alpaca ${res.status}: ${text.slice(0, 200)}`); await new Promise((r) => setTimeout(r, 800 * (i + 1))); continue; }
      if (!res.ok) { const e: any = new Error(`Alpaca ${res.status}: ${text.slice(0, 300)}`); e.status = res.status; throw e; }
      return (text ? JSON.parse(text) : (okEmpty ? undefined : {})) as T;
    } catch (e: any) { if (e.status) throw e; lastErr = e; await new Promise((r) => setTimeout(r, 500 * (i + 1))); }
  }
  throw lastErr;
}

export type Account = { equity: string; cash: string; last_equity: string; buying_power: string; portfolio_value: string; status: string; trading_blocked: boolean };
export const getAccount = () => call<Account>(`${base()}/v2/account`);
export const getClock = () => call<{ is_open: boolean; next_open: string; next_close: string; timestamp: string }>(`${base()}/v2/clock`);
export const getCalendar = (start: string, end: string) => call<{ date: string; open: string; close: string }[]>(`${base()}/v2/calendar?start=${start}&end=${end}`);
export type Position = { symbol: string; qty: string; avg_entry_price: string; current_price: string; market_value: string; unrealized_pl: string; cost_basis?: string; unrealized_plpc?: string; unrealized_intraday_pl?: string };
export const getPositions = () => call<Position[]>(`${base()}/v2/positions`);
export type Order = { id: string; client_order_id: string; symbol: string; side: string; status: string; qty: string; filled_qty: string; filled_avg_price: string | null; filled_at: string | null; submitted_at: string; type?: string; order_class?: string; stop_price?: string | null; limit_price?: string | null; legs?: Order[] | null };
export const getOrder = (id: string) => call<Order>(`${base()}/v2/orders/${id}`);
export const getOrders = (status = "open", limit = 100) => call<Order[]>(`${base()}/v2/orders?status=${status}&limit=${limit}&direction=desc`);
export const cancelOrder = (id: string) => call<void>(`${base()}/v2/orders/${id}`, { method: "DELETE" }, true).catch(() => undefined);
export async function submitOrder(o: { symbol: string; qty: number; side: "buy" | "sell"; client_order_id: string }): Promise<Order> {
  return call<Order>(`${base()}/v2/orders`, { method: "POST", body: JSON.stringify({ ...o, qty: String(o.qty), type: "market", time_in_force: "day" }) });
}
export const getOrderNested = (id: string) => call<Order>(`${base()}/v2/orders/${id}?nested=true`);
// Market buy with a protective stop and a take-profit attached at the broker (OCO: when one fills the other is cancelled). Whole shares only.
export async function submitBracket(o: { symbol: string; qty: number; client_order_id: string; stop_price: number; limit_price: number }): Promise<Order> {
  return call<Order>(`${base()}/v2/orders`, { method: "POST", body: JSON.stringify({
    symbol: o.symbol, qty: String(o.qty), side: "buy", type: "market", time_in_force: "gtc", order_class: "bracket", client_order_id: o.client_order_id,
    take_profit: { limit_price: o.limit_price.toFixed(2) }, stop_loss: { stop_price: o.stop_price.toFixed(2) },
  }) });
}
export const replaceOrder = (id: string, body: { stop_price?: string; limit_price?: string }) => call<Order>(`${base()}/v2/orders/${id}`, { method: "PATCH", body: JSON.stringify(body) });
export const getOrderByClientId = (cid: string) => call<Order>(`${base()}/v2/orders:by_client_order_id?client_order_id=${encodeURIComponent(cid)}`);

export type Snapshot = { latestTrade?: { p: number; t?: string }; latestQuote?: { ap: number; bp: number; t?: string }; dailyBar?: { o: number; c: number; v: number }; prevDailyBar?: { c: number } };
export async function getSnapshots(symbols: string[]): Promise<Record<string, Snapshot>> {
  if (!symbols.length) return {};
  return call(`${DATA}/v2/stocks/snapshots?symbols=${symbols.join(",")}&feed=iex`);
}

export type AlpacaNews = { id: number; headline: string; summary: string; author: string; created_at: string; url: string | null; symbols: string[]; source: string };
export async function getNews(startISO: string, pages = 1, symbols?: string[]): Promise<AlpacaNews[]> {
  const out: AlpacaNews[] = [];
  let token: string | undefined;
  for (let i = 0; i < pages; i++) {
    const r = await call<{ news: AlpacaNews[]; next_page_token?: string }>(
      `${DATA}/v1beta1/news?start=${encodeURIComponent(startISO)}&limit=50&sort=desc&include_content=false${symbols?.length ? `&symbols=${symbols.join(",")}` : ""}${token ? `&page_token=${token}` : ""}`);
    out.push(...(r.news ?? []));
    token = r.next_page_token;
    if (!token) break;
  }
  return out;
}

export const dataGet = <T>(path: string) => call<T>(`${DATA}${path}`);
