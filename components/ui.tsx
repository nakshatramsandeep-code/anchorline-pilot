import type { ReactNode } from "react";
import { money, pct, fmtIST } from "@/lib/time";

export const sgn = (n: number | null | undefined) => (n == null ? "" : n > 0 ? "up" : n < 0 ? "down" : "");

export function Stat({ k, v, s, cls }: { k: string; v: ReactNode; s?: ReactNode; cls?: string }) {
  return (
    <div className="card">
      <div className="k">{k}</div>
      <div className={`v ${cls ?? ""}`}>{v}</div>
      {s ? <div className="s">{s}</div> : null}
    </div>
  );
}

export function EquityChart({ series, base = 100000, scale = 1 }: { series: { ts: string; v: number }[]; base?: number; scale?: number }) {
  const W = 1100, H = 240, P = 36;
  if (series.length < 2) return <div className="chart small">The equity curve appears once the system has recorded a few data points.</div>;
  const vals = series.map((s) => s.v * scale);
  const baseV = base * scale;
  const lo = Math.min(...vals, baseV), hi = Math.max(...vals, baseV);
  const pad = (hi - lo || baseV * 0.002) * 0.15;
  const y = (v: number) => H - P - ((v - (lo - pad)) / (hi - lo + 2 * pad)) * (H - 2 * P);
  const x = (i: number) => P + (i / (series.length - 1)) * (W - 2 * P);
  const pts = vals.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const up = vals[vals.length - 1] >= baseV;
  return (
    <div className="chart">
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Portfolio value over time">
        <line x1={P} x2={W - P} y1={y(baseV)} y2={y(baseV)} stroke="#98a2b3" strokeDasharray="4 4" />
        <text x={P} y={y(baseV) - 6} fontSize="11" fill="#667085">start {money(baseV, 0)}</text>
        <polyline fill="none" stroke={up ? "#0e7a4b" : "#b42318"} strokeWidth="2.2" points={pts} />
        <text x={W - P} y={y(vals[vals.length - 1]) - 8} fontSize="12" textAnchor="end" fill="#1b2430">{money(vals[vals.length - 1], 0)}</text>
        <text x={P} y={H - 10} fontSize="11" fill="#667085">{fmtIST(series[0].ts)}</text>
        <text x={W - P} y={H - 10} fontSize="11" textAnchor="end" fill="#667085">{fmtIST(series[series.length - 1].ts)}</text>
      </svg>
    </div>
  );
}

export const Money = ({ n, dp = 2 }: { n: number | null | undefined; dp?: number }) => <span className={sgn(n)}>{money(n, dp)}</span>;
export const Pct = ({ n }: { n: number | null | undefined }) => <span className={sgn(n)}>{pct(n)}</span>;
