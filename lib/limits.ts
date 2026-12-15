// Scan and cost limits for the news pipeline.
export const LIMITS = {
  newsMaxAgeH: 18,          // news older than this is dropped
  maxScansPerDay: 40,
  minScanGapMin: 25,         // while the market is open
  offHoursGapMin: 55,       // all other hours: about one scan an hour
  scanItems: 60,            // items read per scan
  scanItemsBehind: 120,     // ...when the system is behind on trade count
  judgeCallsPerDay: 40,     // cap on AI news-judging calls per US trading day
  batchSize: 40,            // items per AI call
  skipFirstMin: 5,          // no scans in the first 5 minutes of the session
  skipLastMin: 15,          // ...or the last 15
  tradesPerDayPace: 5,      // 20 completed trades over the pilot => about 5 a day
};
