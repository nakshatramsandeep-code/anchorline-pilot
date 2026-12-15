import "./globals.css";
import type { ReactNode } from "react";

export const metadata = { title: "Anchorline Capital: News-Driven Pilot", description: "Paper-trading pilot dashboard (not investment advice)" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header className="top">
          <span className="brand">Anchorline Capital · News-Driven Pilot</span>
          <nav>
            <a href="/karthik">Karthik: full detail</a>
            <a href="/family/1">Client family view</a>
            <a href="/anand">Mr Anand: summary</a>
          </nav>
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
