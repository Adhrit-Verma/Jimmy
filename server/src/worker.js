// D72: Jimmy's opt-in stats Worker.
//   POST /v1/report   {reports: [...]}  from Jimmy, once a day per install that opted in
//   GET  /v1/rollup?since=YYYY-MM-DD    the sorted rollup, for `python server/pull.py` (needs the token)
//   POST /v1/diag     {install, version, text}  a diagnostic report the user sent by hand (1.0.10)
//   GET  /v1/diag?since=<unix s>        those reports, for pull.py (needs the token)
//   POST /v1/site    one anonymous note per page visit on the website (D94): no id, no IP; country and hour only
//   cron (nightly): yesterday's and today's reports -> rollup rows; raw reports older than 60 days go
// It stores no IP address and no headers: only the validated report and when it arrived. `node server/check.mjs` checks the website's part.

const NAME = /^[A-Za-z0-9._:-]{0,40}$/;
const IDENT = /^[A-Za-z_][A-Za-z0-9_]{0,39}$/;
const DAY = /^\d{4}-\d\d-\d\d$/;
const ROUTES = new Set(["agent", "chat", "clarify", "command", "nav", "pause", "recall", "screen", "show", "stats", "other"]);
const VIAS = new Set(["eye contact", "follow-up", "name", "nav or yes", "pill", "reply", "typed", "other"]);
const int = (v) => (Number.isFinite(v) ? Math.max(0, Math.min(1e9, Math.round(v))) : 0);

// The server's own trust boundary: the same shape Jimmy's telemetry.clean() makes, rebuilt here.
function clean(r) {
  if (!r || typeof r !== "object" || r.schema !== 1 || !DAY.test(r.day) || !/^[0-9a-f]{16}$/.test(r.install)) return null;
  const nums = (o, keys) => Object.fromEntries(keys.map((k) => [k, int(o?.[k])]));
  const map = (o, ok, keys) => Object.fromEntries(Object.entries(o && typeof o === "object" ? o : {})
    .filter(([k]) => ok(k)).slice(0, 80).map(([k, v]) => [k, nums(v, keys)]));
  const out = {
    schema: 1, install: r.install, day: r.day,
    ...Object.fromEntries(["version", "profile", "provider", "camera_mode"].map((k) => [k, NAME.test(r[k] || "") ? r[k] || "" : ""])),
    ...nums(r, ["requests", "cannot", "asked_back", "crashes"]),
    routes: map(r.routes, (k) => ROUTES.has(k), ["n", "p50_ms", "p90_ms"]),
    tools: map(r.tools, (k) => IDENT.test(k), ["n", "slow"]),
    models: map(r.models, (k) => NAME.test(k) && k, ["steps", "slow", "p50_ms"]),
    via: Object.fromEntries(Object.entries(r.via || {}).filter(([k]) => VIAS.has(k)).map(([k, v]) => [k, int(v)])),
  };
  return out.version ? out : null;
}

async function report(req, env) {
  const text = await req.text();
  if (text.length > 64_000) return new Response("too big", { status: 413 });
  let body;
  try { body = JSON.parse(text); } catch { return new Response("bad json", { status: 400 }); }
  const reports = (Array.isArray(body?.reports) ? body.reports : []).slice(0, 14).map(clean).filter(Boolean);
  if (!reports.length) return new Response("nothing valid", { status: 400 });
  const now = Math.floor(Date.now() / 1000);
  await env.DB.batch(reports.map((r) => env.DB.prepare(
    "INSERT OR REPLACE INTO reports (install, day, version, received, body) VALUES (?1, ?2, ?3, ?4, ?5)")
    .bind(r.install, r.day, r.version, now, JSON.stringify(r))));
  return Response.json({ ok: true, stored: reports.length });
}

// 1.0.10: one report the user chose to send. Text, capped; at most 20 a day per install.
async function diag(req, env) {
  const raw = await req.text();
  if (raw.length > 600_000) return new Response("too big", { status: 413 });
  let b;
  try { b = JSON.parse(raw); } catch { return new Response("bad json", { status: 400 }); }
  if (!/^[0-9a-f]{16}$/.test(b?.install || "") || !NAME.test(b?.version || "") || typeof b?.text !== "string" || !b.text.trim())
    return new Response("bad report", { status: 400 });
  const now = Math.floor(Date.now() / 1000);
  const { n } = await env.DB.prepare("SELECT count(*) AS n FROM diag WHERE install = ?1 AND received > ?2")
    .bind(b.install, now - 86_400).first();
  if (n >= 20) return new Response("enough for today", { status: 429 });
  await env.DB.prepare("INSERT INTO diag (install, version, received, text) VALUES (?1, ?2, ?3, ?4)")
    .bind(b.install, b.version, now, b.text.slice(0, 500_000)).run();
  return Response.json({ ok: true });
}

async function readDiag(req, env) {
  if (!env.EXPORT_TOKEN || req.headers.get("Authorization") !== `Bearer ${env.EXPORT_TOKEN}`) return new Response("no", { status: 401 });
  const since = Number(new URL(req.url).searchParams.get("since") || 0) || 0;
  const { results } = await env.DB.prepare(
    "SELECT id, install, version, received, text FROM diag WHERE received > ?1 ORDER BY received LIMIT 50").bind(since).all();
  return Response.json({ reports: results });
}

// D94: one page visit. Rebuilt field by field, so nothing else can be stored. Do Not Track is honoured in the page.
const SITE = "https://jimmy-r80u.onrender.com";
const PAGES = new Set(["/", "/docs/", "/security/", "/benchmark/", "/changelog/", "/privacy/", "/terms/"]);
const SLUG = /^[a-z0-9-]{1,24}$/;
export function cleanVisit(b, country) {
  if (!b || typeof b !== "object" || !PAGES.has(b.p)) return null;
  const pick = (v, ok, other = "") => (typeof v === "string" && ok.test(v) ? v : other);
  const nums = (o, max) => Object.fromEntries(Object.entries(o && typeof o === "object" ? o : {})
    .filter(([k, v]) => SLUG.test(k) && Number.isFinite(v)).slice(0, 40).map(([k, v]) => [k, Math.max(0, Math.min(max, Math.round(v)))]));
  return {
    p: b.p, r: pick(b.r, /^[a-z0-9.-]{1,60}$/, "other"), c: pick(b.c, SLUG),
    d: pick(b.d, /^(phone|tablet|desktop)$/, "other"), o: pick(b.o, /^(windows|android|ios|mac)$/, "other"), l: pick(b.l, /^[a-z]{2}$/),
    g: pick(country, /^[A-Z]{2}$/), t: Math.min(3600, int(b.t)), z: Math.min(100, int(b.z)), ms: Math.min(60_000, int(b.ms)),
    s: nums(b.s, 3600), k: nums(b.k, 99),
  };
}
let minute = 0, inMinute = 0;
async function visit(req, env) {
  if (req.headers.get("Origin") !== SITE) return new Response("no", { status: 403 });
  // ponytail: a cap per running copy of the Worker, enough against a loop; a real limiter if someone tries harder
  const now = Math.floor(Date.now() / 60_000);
  if (now !== minute) { minute = now; inMinute = 0; }
  if (++inMinute > 600) return new Response("later", { status: 429 });
  const text = await req.text();
  if (text.length > 4000) return new Response("too big", { status: 413 });
  let v;
  try { v = cleanVisit(JSON.parse(text), req.cf?.country); } catch { return new Response("bad json", { status: 400 }); }
  if (!v) return new Response("bad visit", { status: 400 });
  const at = new Date();
  await env.DB.prepare("INSERT INTO visits (day, hour, body) VALUES (?1, ?2, ?3)").bind(at.toISOString().slice(0, 10), at.getUTCHours(), JSON.stringify(v)).run();
  return new Response(null, { status: 204 });
}

// The website's day in rollup rows (version = 'site'). SQLite does the counting, so a busy day costs the Worker nothing.
async function rollupSite(env, days) {
  const each = (metric, key, value = "count(*)", rest = "") =>
    `INSERT INTO rollup SELECT ?1, 'site', '${metric}', ${key}, ${value} FROM visits${rest ? ", " + rest : ""} WHERE day = ?1 GROUP BY 4`;
  const f = (k) => `coalesce(json_extract(body, '$.${k}'), '')`, page = f("p");
  const part = `${page} || ' ' || json_each.key`;
  for (const d of days) await env.DB.batch([
    "DELETE FROM rollup WHERE day = ?1 AND version = 'site'",
    each("views", page), each("from", f("r")), each("campaign", f("c")), each("device", f("d")), each("system", f("o")), each("country", f("g")),
    each("language", f("l")), each("hour_utc", "hour"), each("seconds", page, `avg(${f("t")})`), each("depth", page, `avg(${f("z")})`), each("load_ms", page, `avg(${f("ms")})`),
    each("left_in_10s", page, `sum(${f("t")} < 10)`),
    each("reached", part, "count(*)", "json_each(body, '$.s')"), each("section_s", part, "avg(json_each.value)", "json_each(body, '$.s')"),
    each("click", part, "count(*)", "json_each(body, '$.k')"),
    // which door the people who pressed Download or GitHub came through
    each("wanted_from", f("r"), "count(DISTINCT visits.rowid)", "json_each(body, '$.k')").replace(" GROUP BY", " AND (json_each.key LIKE 'download%' OR json_each.key LIKE 'github%' OR json_each.key = 'star') GROUP BY"),
  ].map((q) => env.DB.prepare(q).bind(d)));
}

function median(xs) {
  const s = xs.filter((x) => x > 0).sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : 0;
}

// Sort the raw reports of the given days into rollup rows (rebuilt whole, so a late report counts).
async function rollup(env, days) {
  for (const day of days) {
    const { results } = await env.DB.prepare("SELECT version, body FROM reports WHERE day = ?1").bind(day).all();
    const by = {};
    for (const row of results) {
      const r = JSON.parse(row.body);
      const v = (by[row.version] ??= { installs: 0, requests: 0, cannot: 0, asked_back: 0, crashes: 0, routes: {}, tools: {}, models: {} });
      v.installs += 1;
      for (const k of ["requests", "cannot", "asked_back", "crashes"]) v[k] += r[k] || 0;
      for (const [k, x] of Object.entries(r.routes || {})) (v.routes[k] ??= []).push(x);
      for (const [k, x] of Object.entries(r.tools || {})) { const t = (v.tools[k] ??= { n: 0, slow: 0 }); t.n += x.n; t.slow += x.slow; }
      for (const [k, x] of Object.entries(r.models || {})) (v.models[k] ??= []).push(x);
    }
    const rows = [];
    const put = (version, metric, key, value) => rows.push([day, version, metric, key, value]);
    for (const [version, v] of Object.entries(by)) {
      for (const m of ["installs", "requests", "cannot", "asked_back", "crashes"]) put(version, m, "", v[m]);
      for (const [k, xs] of Object.entries(v.routes)) {
        put(version, "route_n", k, xs.reduce((a, x) => a + x.n, 0));
        put(version, "route_p50_ms", k, median(xs.map((x) => x.p50_ms)));    // ponytail: median of medians
        put(version, "route_p90_ms", k, median(xs.map((x) => x.p90_ms)));
      }
      for (const [k, t] of Object.entries(v.tools)) { put(version, "tool_n", k, t.n); put(version, "tool_slow", k, t.slow); }
      for (const [k, xs] of Object.entries(v.models)) {
        put(version, "model_steps", k, xs.reduce((a, x) => a + x.steps, 0));
        put(version, "model_slow", k, xs.reduce((a, x) => a + x.slow, 0));
        put(version, "model_p50_ms", k, median(xs.map((x) => x.p50_ms)));
      }
    }
    const stmts = [env.DB.prepare("DELETE FROM rollup WHERE day = ?1 AND version != 'site'").bind(day)];
    for (const r of rows) stmts.push(env.DB.prepare(
      "INSERT INTO rollup (day, version, metric, key, value) VALUES (?1, ?2, ?3, ?4, ?5)").bind(...r));
    for (let i = 0; i < stmts.length; i += 90) await env.DB.batch(stmts.slice(i, i + 90));
  }
}

async function readRollup(req, env) {
  const auth = req.headers.get("Authorization") || "";
  if (!env.EXPORT_TOKEN || auth !== `Bearer ${env.EXPORT_TOKEN}`) return new Response("no", { status: 401 });
  const since = new URL(req.url).searchParams.get("since") || "2000-01-01";
  if (!DAY.test(since)) return new Response("since=YYYY-MM-DD", { status: 400 });
  const { results } = await env.DB.prepare(
    "SELECT day, version, metric, key, value FROM rollup WHERE day >= ?1 ORDER BY day, version, metric, key").bind(since).all();
  return Response.json({ rows: results });
}

const day = (offset) => new Date(Date.now() - offset * 86_400_000).toISOString().slice(0, 10);

export default {
  async fetch(req, env) {
    const { pathname } = new URL(req.url);
    if (req.method === "POST" && pathname === "/v1/report") return report(req, env);
    if (req.method === "GET" && pathname === "/v1/rollup") return readRollup(req, env);
    if (req.method === "POST" && pathname === "/v1/diag") return diag(req, env);
    if (req.method === "GET" && pathname === "/v1/diag") return readDiag(req, env);
    if (req.method === "POST" && pathname === "/v1/site") return visit(req, env);
    if (req.method === "POST" && pathname === "/v1/rollup") {          // run it now (the token's owner only)
      if (!env.EXPORT_TOKEN || req.headers.get("Authorization") !== `Bearer ${env.EXPORT_TOKEN}`) return new Response("no", { status: 401 });
      await rollup(env, [day(2), day(1), day(0)]);
      await rollupSite(env, [day(1), day(0)]);
      return Response.json({ ok: true });
    }
    return new Response("Jimmy stats: opt-in, numbers only.", { status: 404 });
  },
  async scheduled(_event, env) {
    await rollup(env, [day(2), day(1), day(0)]);
    await rollupSite(env, [day(1), day(0)]);
    await env.DB.prepare("DELETE FROM reports WHERE received < ?1").bind(Math.floor(Date.now() / 1000) - 60 * 86_400).run();
    await env.DB.prepare("DELETE FROM diag WHERE received < ?1").bind(Math.floor(Date.now() / 1000) - 60 * 86_400).run();
    await env.DB.prepare("DELETE FROM visits WHERE day < ?1").bind(day(60)).run();
  },
};
