import "./globals.css";
import type { ReactNode } from "react";
import { Rail, CmdSearch } from "@/components/Shell";
import { headerStats, tradedTickers } from "@/lib/data";
import { money, pct } from "@/lib/time";

export const metadata = { title: "Anchorline Capital: News-Driven Pilot", description: "Paper-trading pilot dashboard (not investment advice)" };
export const dynamic = "force-dynamic";

export default async function RootLayout({ children }: { children: ReactNode }) {
  const [h, tk] = await Promise.all([headerStats(), tradedTickers().catch(() => [] as any[])]);
  return (
    <html lang="en">
      <body>
        <div className="shell">
          <Rail />
          <div className="col">
            <div className="ticker">
              <div className="chip">Portfolio <b className="">{money(h.equity)}</b></div>
              <div className="chip">Return <b className={h.ret >= 0 ? "up" : "down"}>{pct(h.ret)}</b></div>
              <div className="chip">Cash <b>{money(h.cash, 0)}</b></div>
              <div className="chip">Open <b>{h.open}</b></div>
              <div className="chip">Completed <b>{h.closed} / 20</b></div>
              <div className="chip acct">Account <b>Alpaca paper</b></div>
              <div className="grow" />
              <CmdSearch tickers={tk.map((t: any) => t.ticker)} />
              <div className="live"><span className="dot" /> Live</div>
            </div>
            <main className="wrap">
              {children}
              <div className="foot">Paper account only · pilot 14–18 Dec 2026 · practice money, not investment advice</div>
            </main>
          </div>
        </div>
      </body>
    </html>
  );
}
