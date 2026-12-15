import { getBars, timeframeFor, Bar } from "./bars";

// The window we show for one trade: from a few hours before the news/entry until a few hours after the exit (or now).
export async function loadTradeBars(t: any): Promise<{ bars: Bar[]; tf: string; start: string; end: string | undefined }> {
  const opened = new Date(t.opened_at ?? t.created_at).getTime();
  const news = t.news_published_at ? new Date(t.news_published_at).getTime() : opened;
  const floor = Date.now() - 10 * 86400e3;
  const start = new Date(Math.max(floor, Math.min(opened, news) - 5 * 3600e3)).toISOString();
  const endMs = t.closed_at ? new Date(t.closed_at).getTime() + 3 * 3600e3 : null;
  const end = endMs && endMs < Date.now() - 20 * 60e3 ? new Date(endMs).toISOString() : undefined;
  const tf = timeframeFor(start, end);
  const bars = await getBars(t.ticker, tf, start, end);
  return { bars, tf, start, end };
}
