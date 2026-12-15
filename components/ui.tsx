import type { ReactNode } from "react";
import { money, pct } from "@/lib/time";
import Chart from "./Chart";

export const arrow = (n: number | null | undefined) => (n == null ? "" : n > 0 ? "▲ " : n < 0 ? "▼ " : "");

export function Metric({ k, v, f }: { k: string; v: ReactNode; f?: ReactNode }) {
  return (
    <div className="cell">
      <div className="h cap">{k}</div>
      <div className="v">{v}</div>
      <div className="f">{f ?? " "}</div>
    </div>
  );
}

export function Pane({ title, right, children, id }: { title: string; right?: ReactNode; children: ReactNode; id?: string }) {
  return (
    <section className="pane" id={id}>
      <div className="phead"><span className="cap">{title}</span><span className="mono muted">{right}</span></div>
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

export const Money = ({ n, dp = 2 }: { n: number | null | undefined; dp?: number }) => <span>{n != null && n > 0 ? "+" : ""}{money(n, dp)}</span>;
export const Pct = ({ n }: { n: number | null | undefined }) => <span>{arrow(n)}{pct(n)}</span>;
export const Pill = ({ s }: { s: string }) => <span className={`pill ${s}`}>{s}</span>;
