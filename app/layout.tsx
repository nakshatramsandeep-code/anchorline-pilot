import "./globals.css";
import type { ReactNode } from "react";
import { Nav, CmdSearch } from "@/components/Shell";
import { q } from "@/lib/db";
import { fmtIST } from "@/lib/time";

export const metadata = { title: "Anchorline Capital: News-Driven Pilot", description: "Paper-trading pilot dashboard (not investment advice)" };
export const dynamic = "force-dynamic";

async function lastSync() {
  try {
    const r = await q<any>("SELECT ts FROM equity_snapshots ORDER BY ts DESC LIMIT 1");
    return r.length ? fmtIST(r[0].ts) : "waiting for first sync";
  } catch { return "unavailable"; }
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  const last = await lastSync();
  return (
    <html lang="en">
      <body>
        <header className="bar">
          <div className="bar-in">
            <div className="brand"><i>A</i> Anchorline</div>
            <Nav />
            <div className="grow" />
            <CmdSearch />
            <div className="live" title={`Last sync ${last}`}><span className="dot" /> Live · Paper account</div>
          </div>
        </header>
        <main className="wrap">
          {children}
          <div className="foot">Paper account only · pilot 14–18 Dec 2026 · last sync {last} · practice money, not investment advice</div>
        </main>
      </body>
    </html>
  );
}
