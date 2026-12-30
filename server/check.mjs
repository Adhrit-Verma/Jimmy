// node server/check.mjs: the website's visits, through the real handler and real SQLite (Node 22.5+), no network.
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import worker, { cleanVisit } from "./src/worker.js";

const db = new DatabaseSync(":memory:");
db.exec(readFileSync(new URL("./schema.sql", import.meta.url), "utf8"));
const stmt = (sql, args = []) => ({ bind: (...a) => stmt(sql, a),
  run: async () => db.prepare(sql.replace(/\?(\d)/g, ":a$1")).run(Object.fromEntries(args.map((v, i) => [`a${i + 1}`, v]))),
  all: async () => ({ results: db.prepare(sql.replace(/\?(\d)/g, ":a$1")).all(Object.fromEntries(args.map((v, i) => [`a${i + 1}`, v]))) }) });
const env = { EXPORT_TOKEN: "t", DB: { prepare: (s) => stmt(s), batch: async (xs) => { for (const x of xs) await x.run(); } } };
const site = "https://jimmy-r80u.onrender.com";
const post = (body, origin = site) => worker.fetch(new Request("https://x/v1/site", { method: "POST", headers: { Origin: origin, "CF-Connecting-IP": "203.0.113.9" }, body: JSON.stringify(body) }), env);
const v = { p: "/", r: "news.ycombinator.com", c: "hn", d: "desktop", o: "windows", l: "en", t: 41, z: 88, ms: 310, s: { ask: 12, quiet: 9 }, k: { "download-hero": 1 }, email: "a@b.c", ip: "203.0.113.9" };

assert.equal((await post(v)).status, 204);
assert.equal((await post({ ...v, r: "google.com", t: 4, k: {} })).status, 204);
assert.equal((await post(v, "https://evil.example")).status, 403);
assert.equal((await post({ ...v, p: "/admin" })).status, 400);
assert.equal((await post({ ...v, s: { x: "y".repeat(5000) } })).status, 413);
const odd = cleanVisit({ ...v, r: "<script>", s: { "bad key!": 1, ask: 1e12, no: "text" } }, "nowhere");
assert.deepEqual([odd.r, odd.s, odd.g], ["other", { ask: 3600 }, ""]);
const kept = db.prepare("SELECT body FROM visits").all().map((r) => r.body).join();
assert(!/203\.0|a@b|email/.test(kept), "nothing personal is stored");

const auth = { Authorization: "Bearer t" };
assert.equal((await worker.fetch(new Request("https://x/v1/rollup", { method: "POST", headers: auth }), env)).status, 200);
await worker.fetch(new Request("https://x/v1/rollup", { method: "POST", headers: auth }), env);          // twice: rebuilt, not doubled
const { rows } = await (await worker.fetch(new Request("https://x/v1/rollup?since=2000-01-01", { headers: auth }), env)).json();
const get = (m, k) => rows.find((r) => r.version === "site" && r.metric === m && r.key === k)?.value;
assert.equal(get("views", "/"), 2); assert.equal(get("from", "google.com"), 1); assert.equal(get("left_in_10s", "/"), 1);
assert.equal(get("section_s", "/ ask"), 12); assert.equal(get("click", "/ download-hero"), 1); assert.equal(get("wanted_from", "news.ycombinator.com"), 1);
assert.equal(get("wanted_from", "google.com"), undefined);
console.log("ok");
