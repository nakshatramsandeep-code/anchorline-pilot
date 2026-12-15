import type { ReactNode } from "react";
import { money, pct } from "@/lib/time";
import Chart from "./Chart";

export const arrow = (n: number | null | undefined) => (n == null ? "" : n > 0 ? "▲ " : n < 0 ? "▼ " : "");
const tone = (n: number | null | undefined) => (n == null ? "" : n > 0 ? "up" : n < 0 ? "down" : "");

export function Metric({ k, v, f }: { k: string; v: ReactNode; f?: ReactNode }) {
  return (
    <div className="cell">
      <div className="cap">{k}</div>
      <div className="v">{v}</div>
      <div className="f">{f ?? " "}</div>
    </div>
  );
}

export function Pane({ title, right, children, id }: { title: string; right?: ReactNode; children: ReactNode; id?: string }) {
  return (
    <section className="pane" id={id}>
      <div className="phead"><span className="cap">{title}</span><span className="muted">{right}</span></div>
      {children}
    </section>
  );
}

export function Title({ h, sub }: { h: string; sub?: ReactNode }) {
  return (
    <div className="title">
      <h1>{h}</h1>
      {sub ? <div className="sub">{sub}</div> : null}
    </div>
  );
}

export const EquityChart = Chart;

export const Money = ({ n, dp = 2 }: { n: number | null | undefined; dp?: number }) => <span className={tone(n)}>{n != null && n > 0 ? "+" : ""}{money(n, dp)}</span>;
export const Pct = ({ n }: { n: number | null | undefined }) => <span className={tone(n)}>{arrow(n)}{pct(n)}</span>;
export const Pill = ({ s }: { s: string }) => <span className={`pill ${s}`}>{s}</span>;

export function Ticker({ t, sub }: { t: string; sub?: ReactNode }) {
  return (
    <a className="tk" href={`/stock/${t}`}>
      <span className="tkb">{t.slice(0, 2)}</span>
      <span><b>{t}</b>{sub ? <div className="muted mono">{sub}</div> : null}</span>
    </a>
  );
}

export function Spark({ closes, up }: { closes: number[]; up?: boolean }) {
  if (closes.length < 2) return <span className="muted mono">no data</span>;
  const lo = Math.min(...closes), hi = Math.max(...closes), sp = hi - lo || 1;
  const pts = closes.map((c, i) => `${((i / (closes.length - 1)) * 96).toFixed(1)},${(26 - ((c - lo) / sp) * 24).toFixed(1)}`).join(" ");
  const rising = up ?? closes[closes.length - 1] >= closes[0];
  return (
    <svg className="spark" viewBox="0 0 96 28" preserveAspectRatio="none" aria-hidden="true">
      <polyline fill="none" stroke={rising ? "#f58a1f" : "#ff5a5f"} strokeWidth="1.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" points={pts} />
    </svg>
  );
}
