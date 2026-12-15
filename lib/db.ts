import { neon } from "@neondatabase/serverless";

let _sql: ReturnType<typeof neon> | null = null;
export function sql() {
  if (!_sql) {
    if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL not set");
    _sql = neon(process.env.DATABASE_URL);
  }
  return _sql;
}

// Run a parameterised query and return rows.
export async function q<T = any>(text: string, params: any[] = []): Promise<T[]> {
  const rows = await (sql() as any).query(text, params);
  return rows as T[];
}

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS config_versions (
     id SERIAL PRIMARY KEY, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     source TEXT NOT NULL, note TEXT, config JSONB NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS sources (
     key TEXT PRIMARY KEY, alpha DOUBLE PRECISION NOT NULL DEFAULT 2, beta DOUBLE PRECISION NOT NULL DEFAULT 2,
     n INT NOT NULL DEFAULT 0, wins INT NOT NULL DEFAULT 0, losses INT NOT NULL DEFAULT 0,
     updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `CREATE TABLE IF NOT EXISTS news_items (
     id TEXT PRIMARY KEY, source_key TEXT NOT NULL, source_name TEXT, headline TEXT NOT NULL, summary TEXT,
     url TEXT NOT NULL, tickers TEXT[] NOT NULL DEFAULT '{}', published_at TIMESTAMPTZ NOT NULL,
     fetched_at TIMESTAMPTZ NOT NULL DEFAULT now(), analyzed BOOLEAN NOT NULL DEFAULT false,
     url_status INT, url_checked_at TIMESTAMPTZ)`,
  `CREATE TABLE IF NOT EXISTS signals (
     id SERIAL PRIMARY KEY, news_id TEXT NOT NULL REFERENCES news_items(id), ticker TEXT NOT NULL,
     direction TEXT NOT NULL, event_type TEXT, confidence DOUBLE PRECISION, materiality INT,
     horizon_days INT, rationale TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     status TEXT NOT NULL DEFAULT 'new', status_reason TEXT, UNIQUE (news_id, ticker))`,
  `CREATE TABLE IF NOT EXISTS trades (
     id SERIAL PRIMARY KEY, signal_id INT, ticker TEXT NOT NULL, status TEXT NOT NULL,
     qty INT, size_value DOUBLE PRECISION, entry_order_id TEXT, entry_price DOUBLE PRECISION,
     opened_at TIMESTAMPTZ, entry_date DATE, exit_order_id TEXT, exit_price DOUBLE PRECISION,
     closed_at TIMESTAMPTZ, exit_reason TEXT, exit_requested_at TIMESTAMPTZ, exit_attempt INT NOT NULL DEFAULT 0,
     pnl DOUBLE PRECISION, ret_pct DOUBLE PRECISION,
     source_key TEXT, source_url TEXT, headline TEXT, event_type TEXT, reason TEXT,
     confidence DOUBLE PRECISION, trust_at_entry DOUBLE PRECISION,
     created_at TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `CREATE TABLE IF NOT EXISTS decisions (
     id SERIAL PRIMARY KEY, ts TIMESTAMPTZ NOT NULL DEFAULT now(), ticker TEXT, signal_id INT,
     outcome TEXT NOT NULL, reason TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS emails (
     id SERIAL PRIMARY KEY, direction TEXT NOT NULL, provider_id TEXT, ts TIMESTAMPTZ NOT NULL DEFAULT now(),
     from_addr TEXT, to_addr TEXT, subject TEXT, body TEXT, classification TEXT, action_taken TEXT,
     reported BOOLEAN NOT NULL DEFAULT false)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS emails_provider_uq ON emails(direction, provider_id) WHERE provider_id IS NOT NULL`,
  `CREATE TABLE IF NOT EXISTS equity_snapshots (
     ts TIMESTAMPTZ NOT NULL DEFAULT now(), equity DOUBLE PRECISION NOT NULL, cash DOUBLE PRECISION,
     positions_value DOUBLE PRECISION)`,
  `ALTER TABLE equity_snapshots ADD COLUMN IF NOT EXISTS invested DOUBLE PRECISION`,
  `CREATE INDEX IF NOT EXISTS equity_ts ON equity_snapshots(ts)`,
  `CREATE TABLE IF NOT EXISTS llm_calls (
     id SERIAL PRIMARY KEY, ts TIMESTAMPTZ NOT NULL DEFAULT now(), purpose TEXT, model TEXT,
     in_tokens INT, out_tokens INT, cost_usd DOUBLE PRECISION)`,
  `CREATE TABLE IF NOT EXISTS job_runs (key TEXT PRIMARY KEY, ran_at TIMESTAMPTZ NOT NULL DEFAULT now(), detail TEXT)`,
  `CREATE TABLE IF NOT EXISTS run_log (
     id SERIAL PRIMARY KEY, ts TIMESTAMPTZ NOT NULL DEFAULT now(), level TEXT, msg TEXT)`,
  `ALTER TABLE news_items ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'news'`,
  `ALTER TABLE news_items ADD COLUMN IF NOT EXISTS flag TEXT`,
  `ALTER TABLE trades ADD COLUMN IF NOT EXISTS stop_pct DOUBLE PRECISION`,
  `ALTER TABLE trades ADD COLUMN IF NOT EXISTS target_pct DOUBLE PRECISION`,
  `ALTER TABLE trades ADD COLUMN IF NOT EXISTS stop_price DOUBLE PRECISION`,
  `ALTER TABLE trades ADD COLUMN IF NOT EXISTS target_price DOUBLE PRECISION`,
  `ALTER TABLE trades ADD COLUMN IF NOT EXISTS initial_stop_price DOUBLE PRECISION`,
  `ALTER TABLE trades ADD COLUMN IF NOT EXISTS atr_pct DOUBLE PRECISION`,
  `ALTER TABLE trades ADD COLUMN IF NOT EXISTS hwm_price DOUBLE PRECISION`,
  `ALTER TABLE trades ADD COLUMN IF NOT EXISTS bracket BOOLEAN NOT NULL DEFAULT false`,
  `ALTER TABLE trades ADD COLUMN IF NOT EXISTS learn_s DOUBLE PRECISION`,
  `ALTER TABLE trades ADD COLUMN IF NOT EXISTS trade_no INT`,
  `ALTER TABLE trades ADD COLUMN IF NOT EXISTS features JSONB`,
  `ALTER TABLE trades ADD COLUMN IF NOT EXISTS memo TEXT`,
  `ALTER TABLE trades ADD COLUMN IF NOT EXISTS lwm_price DOUBLE PRECISION`,
  `ALTER TABLE trades ADD COLUMN IF NOT EXISTS mfe_pct DOUBLE PRECISION`,
  `ALTER TABLE trades ADD COLUMN IF NOT EXISTS mae_pct DOUBLE PRECISION`,
  `CREATE TABLE IF NOT EXISTS learn_stats (
     dim TEXT NOT NULL, bucket TEXT NOT NULL, alpha DOUBLE PRECISION NOT NULL DEFAULT 2, beta DOUBLE PRECISION NOT NULL DEFAULT 2,
     n INT NOT NULL DEFAULT 0, updated_at TIMESTAMPTZ NOT NULL DEFAULT now(), PRIMARY KEY (dim, bucket))`,
  `CREATE TABLE IF NOT EXISTS shadow (
     id SERIAL PRIMARY KEY, signal_id INT UNIQUE, ticker TEXT NOT NULL, cls TEXT NOT NULL, reason TEXT, price0 DOUBLE PRECISION NOT NULL,
     features JSONB, ts TIMESTAMPTZ NOT NULL DEFAULT now(), ret_4h DOUBLE PRECISION, ret_1d DOUBLE PRECISION, done BOOLEAN NOT NULL DEFAULT false)`,
  `ALTER TABLE trades ADD COLUMN IF NOT EXISTS stop_leg_id TEXT`,
  `ALTER TABLE trades ADD COLUMN IF NOT EXISTS tp_leg_id TEXT`,
  `CREATE TABLE IF NOT EXISTS scans (
     id SERIAL PRIMARY KEY, ts TIMESTAMPTZ NOT NULL DEFAULT now(), et_date DATE NOT NULL, kind TEXT NOT NULL,
     added INT, analyzed INT, signals INT, calls INT, item_limit INT, note TEXT)`,
  `CREATE TABLE IF NOT EXISTS families (
     id SERIAL PRIMARY KEY, name TEXT NOT NULL, contact TEXT NOT NULL, share_pct DOUBLE PRECISION NOT NULL)`,
];

const FAMILIES: [string, string, number][] = [
  ["Iyer Family", "Meena Iyer", 12], ["Subramaniam Family", "R. Subramaniam", 10],
  ["Krishnan Family", "Lakshmi Krishnan", 9], ["Patel Family", "Hiren Patel", 9],
  ["Nair Family", "Anita Nair", 8], ["Chettiar Family", "S. Chettiar", 8],
  ["Reddy Family", "Kavya Reddy", 7], ["Gounder Family", "P. Gounder", 7],
  ["Menon Family", "Rajesh Menon", 6], ["Sharma Family", "Neha Sharma", 6],
  ["Pillai Family", "Deepa Pillai", 5], ["Naidu Family", "V. Naidu", 5],
  ["Varma Family", "Suresh Varma", 4], ["Joseph Family", "Mary Joseph", 4],
];

let schemaReady = false;
export async function ensureSchema() {
  if (schemaReady) return;
  for (const stmt of SCHEMA) await q(stmt);
  const [{ c }] = await q<{ c: string }>("SELECT count(*)::text AS c FROM families");
  if (Number(c) === 0) {
    for (const [name, contact, share] of FAMILIES)
      await q("INSERT INTO families(name, contact, share_pct) VALUES ($1,$2,$3)", [name, contact, share]);
  }
  schemaReady = true;
}

export async function log(level: "info" | "warn" | "error", msg: string) {
  try { await q("INSERT INTO run_log(level,msg) VALUES ($1,$2)", [level, msg.slice(0, 2000)]); } catch {}
}

// Returns true if this caller won the right to run `key` (used for once-a-day jobs and the tick lock).
export async function claim(key: string, minAgeSeconds: number | null, detail = ""): Promise<boolean> {
  if (minAgeSeconds == null) {
    const r = await q("INSERT INTO job_runs(key, detail) VALUES ($1,$2) ON CONFLICT (key) DO NOTHING RETURNING key", [key, detail]);
    return r.length > 0;
  }
  const r = await q(
    `INSERT INTO job_runs(key, detail) VALUES ($1,$2)
     ON CONFLICT (key) DO UPDATE SET ran_at = now(), detail = EXCLUDED.detail
     WHERE job_runs.ran_at < now() - ($3 || ' seconds')::interval RETURNING key`,
    [key, detail, String(minAgeSeconds)],
  );
  return r.length > 0;
}
