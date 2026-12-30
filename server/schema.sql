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

-- 1.0.10: diagnostic reports the user sent by hand (Settings -> "Send a diagnostic report"):
-- the report Jimmy makes for problems plus the user's last requests. Kept 60 days.
CREATE TABLE IF NOT EXISTS diag (
  id       INTEGER PRIMARY KEY,
  install  TEXT NOT NULL,
  version  TEXT NOT NULL,
  received INTEGER NOT NULL,       -- unix seconds
  text     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS diag_received ON diag (received);

-- D94: one row per page visit on the website, with nothing in it that links two visits. Kept 60 days;
-- the nightly totals go to rollup as version = 'site'.
CREATE TABLE IF NOT EXISTS visits (
  day  TEXT NOT NULL,              -- YYYY-MM-DD, UTC
  hour INTEGER NOT NULL,           -- UTC
  body TEXT NOT NULL               -- page, referring site, device kind, country, seconds per section, buttons pressed
);
CREATE INDEX IF NOT EXISTS visits_day ON visits (day);
