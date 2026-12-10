-- D72: Jimmy's opt-in stats. Raw daily reports (kept 60 days) and the nightly rollup (kept).
CREATE TABLE IF NOT EXISTS reports (
  install  TEXT NOT NULL,          -- random id from the user's settings, no account
  day      TEXT NOT NULL,          -- YYYY-MM-DD, the user's local day
  version  TEXT NOT NULL,
  received INTEGER NOT NULL,       -- unix seconds
  body     TEXT NOT NULL,          -- the cleaned JSON report
  PRIMARY KEY (install, day)       -- a resend replaces, never duplicates
);
CREATE INDEX IF NOT EXISTS reports_received ON reports (received);

-- One row per (day, version, metric, key): what `python server/pull.py` downloads.
CREATE TABLE IF NOT EXISTS rollup (
  day     TEXT NOT NULL,
  version TEXT NOT NULL,
  metric  TEXT NOT NULL,           -- installs, requests, route_n, route_p50_ms, route_p90_ms, tool_n,
                                   -- tool_slow, model_steps, model_slow, model_p50_ms, cannot, asked_back, crashes
  key     TEXT NOT NULL DEFAULT '',-- the route, tool or model; '' for totals
  value   REAL NOT NULL,
  PRIMARY KEY (day, version, metric, key)
);
