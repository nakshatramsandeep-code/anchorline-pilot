import "./globals.css";
import type { ReactNode } from "react";
import { Nav, Crumb, CmdSearch } from "@/components/Shell";
import { q } from "@/lib/db";
import { fmtIST } from "@/lib/time";

export const metadata = { title: "Anchorline Capital: News-Driven Pilot", description: "Paper-trading pilot dashboard (not investment advice)" };
export const dynamic = "force-dynamic";

async function status() {
  try {
    const r = await q<any>("SELECT ts FROM equity_snapshots ORDER BY ts DESC LIMIT 1");
    return r.length ? fmtIST(r[0].ts) : "WAITING";
  } catch { return "UNAVAILABLE"; }
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  const last = await status();
  return (
    <html lang="en">
      <body>
        <div className="app">
          <aside className="side">
            <div className="brand"><i /> Anchorline</div>
            <Nav />
            <div className="sidefoot">
              <div><span className="dot" />STATUS <b>LIVE</b></div>
              <div>MODE <b>PAPER ONLY</b></div>
              <div>LAST SYNC <b>{last}</b></div>
              <div>PILOT <b>14–18 DEC 2026</b></div>
            </div>
          </aside>
          <div className="main">
            <header className="bar">
              <Crumb />
              <div className="barright">
                <CmdSearch />
                <a className="gear" href="/karthik#rules" title="Rules in force" aria-label="Rules in force">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" /></svg>
                </a>
              </div>
            </header>
            <div className="content">{children}</div>
          </div>
        </div>
      </body>
    </html>
  );
}
