// D64: Jimmy updates itself from this repo's GitHub Releases. No library: one JSON request,
// two downloads, a SHA-256 check, then the release's own setup, run silently.
//
// The overlay (long-running) checks 10 minutes after start and every 6 h after; a newer setup is
// downloaded into <data>\cache\update (the drive the user chose, never C:) and verified
// against the release's .sha256. Then a Windows notification: click to update now, or it
// installs the next time Jimmy.exe starts (the launcher). Installing stops Jimmy (its Python
// in <data>\runtime and the Jimmy.exe processes), runs the setup with /S --jimmy-restart, and the
// setup starts Jimmy again. `auto_update: false` in settings.json turns all of it off.
const fs = require("fs");
const os = require("os");
const path = require("path");
const cp = require("child_process");
const https = require("https");
const crypto = require("crypto");

const REPO = "Adhrit-Verma/Jimmy";
const UA = { "User-Agent": "Jimmy-Updater" };
const POINTER = path.join(process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"), "Jimmy", "location.json");
const readJson = (f) => JSON.parse(fs.readFileSync(f, "utf8").replace(/^﻿/, ""));
const dataDir = () => { try { return readJson(POINTER).data || null; } catch { return null; } };
const dir = (data) => path.join(data, "cache", "update");
// Never throws: right after an update the setup that started Jimmy again is still running from
// this folder, and Windows won't delete it. The 1.0.2 clean-machine test caught the launcher
// dying on that before it started anything. What's left goes at the next check.
const clear = (data) => { try { fs.rmSync(dir(data), { recursive: true, force: true }); } catch { /* in use */ } };

// "1.2.10" > "1.2.9"; a leading "v" is fine; anything after "-" is ignored.
function newer(a, b) {
  const n = (v) => String(v).replace(/^v/, "").split("-")[0].split(".").map((x) => parseInt(x, 10) || 0);
  const [x, y] = [n(a), n(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  }
  return false;
}

function enabled(data) {
  try { return readJson(path.join(data, "settings.json")).auto_update !== false; } catch { return true; }
}

// GET with redirects (release assets redirect to a CDN). onRes gets the final 200 response.
function get(url, onRes, onError, hops = 0) {
  https.get(url, { headers: { ...UA, Accept: "application/vnd.github+json" }, timeout: 30000 }, (res) => {
    if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && hops < 6) {
      res.resume();
      return get(new URL(res.headers.location, url).toString(), onRes, onError, hops + 1);
    }
    if (res.statusCode !== 200) { res.resume(); return onError(new Error(`HTTP ${res.statusCode} for ${url}`)); }
    onRes(res);
  }).on("error", onError).on("timeout", function () { this.destroy(new Error(`timed out: ${url}`)); });
}

const text = (url) => new Promise((resolve, reject) => get(url, (res) => {
  let s = "";
  res.setEncoding("utf8");
  res.on("data", (c) => { s += c; if (s.length > 1e6) res.destroy(new Error("too big")); });
  res.on("end", () => resolve(s));
  res.on("error", reject);
}, reject));

// A file, its SHA-256 checked as it streams; it only gets its real name when it matches.
function download(url, dest, sha256, onProgress) {
  return new Promise((resolve, reject) => get(url, (res) => {
    const total = Number(res.headers["content-length"] || 0);
    const hash = crypto.createHash("sha256");
    const out = fs.createWriteStream(dest + ".part");
    let done = 0;
    res.on("data", (c) => { done += c.length; hash.update(c); onProgress?.(done, total); });
    res.pipe(out);
    out.on("finish", () => {
      if (sha256 && hash.digest("hex") !== sha256) {
        fs.rmSync(dest + ".part", { force: true });
        return reject(new Error("download doesn't match its SHA-256"));
      }
      fs.renameSync(dest + ".part", dest);
      resolve(dest);
    });
    out.on("error", reject);
  }, reject));
}

function sha256File(f) {
  const h = crypto.createHash("sha256");
  h.update(fs.readFileSync(f));
  return h.digest("hex");
}

// D86: is "What's new" due? "show" once per version, "first" on a fresh install (nothing is new to
// someone who just met Jimmy), "" when it has been seen. <data>/whatsnew.json remembers.
const NEWS = (data) => path.join(data, "whatsnew.json");
function news(data, version, now = Date.now()) {
  const read = (f, key) => { try { return readJson(f)[key]; } catch { return undefined; } };
  const seen = read(NEWS(data), "seen");
  if (seen === version) return "";
  const installed = Date.parse(read(path.join(data, "runtime", "ready.json"), "at")) || 0;
  return !seen && now - installed < 3600_000 ? "first" : "show";
}
function newsSeen(data, version) { try { fs.writeFileSync(NEWS(data), JSON.stringify({ seen: version })); } catch { /* asks again next time */ } }

// A downloaded, verified update newer than `version`, or null. Clears what an installed
// update left behind, and one that was tried and didn't take: a setup that fails must not
// stop Jimmy from starting, every time (the overlay downloads it again later).
function pending(data, version) {
  if (!data || !enabled(data)) return null;
  try {
    const p = readJson(path.join(dir(data), "pending.json"));
    if (!p.tried && newer(p.version, version) && fs.existsSync(p.file) && sha256File(p.file) === p.sha256) return p;
  } catch { /* nothing pending */ }
  clear(data);
  return null;
}

// Look for a newer release; download and verify it. Resolves to the pending update or null.
// D70: what this installed copy was built on (installer/build.py base_id); "" for older copies.
function installedBase() {
  try { return readJson(path.join(process.resourcesPath, "jimmy", "jimmy-installed.json")).base || ""; } catch { return ""; }
}

// D66: `state` tells the status dock where it is: checking, up-to-date, downloading (with
// progress 0-1), ready, off (switched off in Settings), error.
async function check({ version, data, log = () => {}, state = () => {} }) {
  if (!data || !enabled(data)) { state({ phase: "off" }); return null; }
  const have = pending(data, version);
  state({ phase: "checking" });
  const rel = JSON.parse(await text(`https://api.github.com/repos/${REPO}/releases/latest`));
  const latest = String(rel.tag_name || "").replace(/^v/, "");
  if (!latest || !newer(latest, version)) { state({ phase: "uptodate", latest: latest || version }); return null; }
  if (have && have.version === latest) { state({ phase: "ready", latest }); return have; }
  // D70: a patch (about 1 MB: app.asar + Jimmy's Python) when this copy stands on the same base
  // as the release; the full setup (170 MB) otherwise, as before.
  const base = installedBase();
  const exe = (base && (rel.assets || []).find((a) => a.name === `Jimmy-Patch-${latest}-${base}.zip`))
    || (rel.assets || []).find((a) => /^Jimmy-Setup-[\d.]+\.exe$/.test(a.name));
  const sum = (rel.assets || []).find((a) => exe && a.name === exe.name + ".sha256");
  if (!exe || !sum) {
    log(`[update] ${latest}: the release has no setup and .sha256`);
    state({ phase: "error", latest, error: "the release has no setup yet" });
    return null;
  }
  const sha256 = (await text(sum.browser_download_url)).trim().split(/\s+/)[0].toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(sha256)) { log(`[update] ${latest}: unreadable .sha256`); return null; }
  clear(data);
  fs.mkdirSync(dir(data), { recursive: true });
  const file = path.join(dir(data), exe.name);
  log(`[update] downloading Jimmy ${latest} (${Math.round(exe.size / 1e6)} MB)`);
  let shown = -1;
  state({ phase: "downloading", latest, progress: 0, size: exe.size });
  await download(exe.browser_download_url, file, sha256, (done, total) => {
    const pct = Math.floor((100 * done) / (total || exe.size || 1));
    if (pct !== shown) { shown = pct; state({ phase: "downloading", latest, progress: pct / 100, size: exe.size }); }
  });
  const p = { version: latest, file, sha256, kind: exe.name.endsWith(".zip") ? "patch" : "setup" };
  fs.writeFileSync(path.join(dir(data), "pending.json"), JSON.stringify(p));
  log(`[update] Jimmy ${latest} is ready`);
  state({ phase: "ready", latest });
  return p;
}

// Stop Jimmy, run the setup silently over the same folder, start Jimmy again (--jimmy-restart: installer.nsh's customInstall).
// A detached PowerShell does it, so it outlives the Jimmy.exe that asked.
function apply(p, data, install) {
  // 0. One try per download (see pending()).
  fs.writeFileSync(path.join(path.dirname(p.file), "pending.json"), JSON.stringify({ ...p, tried: true }));
  // 1. Jimmy's Python (its files are in use) stops first, while we wait.
  const q = (s) => String(s).replace(/'/g, "''");
  cp.spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
    `Get-Process | Where-Object { $_.Path -like '${q(data)}\\runtime\\*' } | Stop-Process -Force; Start-Sleep -Seconds 1`],
    { stdio: "ignore", windowsHide: true, timeout: 30000 });
  // D70: a patch is applied by Jimmy's own pythonw (jimmy/patch.py: wait for us to quit, swap
  // app.asar and the Python code, start Jimmy). pythonw is a GUI program, so detached works.
  if (p.kind === "patch") {
    const pyw = path.join(data, "runtime", "venv", "Scripts", "pythonw.exe");
    cp.spawn(pyw, [path.join(install, "resources", "jimmy", "jimmy", "patch.py"), p.file, install],
             { detached: true, stdio: "ignore", cwd: data }).unref();
    return;
  }
  // 2. The setup, detached: Node puts other children in a job that dies with their parent, and
  // the setup outlives us (the caller exits next). It stops any other Jimmy.exe itself.
  // /D= must come last and unquoted (NSIS), hence the verbatim command line.
  cp.spawn(p.file, ["/S", "--jimmy-restart", `/D=${install}`],
           { detached: true, stdio: "ignore", windowsVerbatimArguments: true, argv0: `"${p.file}"` }).unref();
}

// 1.0.10: Start with Windows, in one place for both processes. The launcher wrote the startup entry
// under Electron's default name ("electron.app.Jimmy"); the overlay, which sets its own app id
// for toasts, read and removed "dev.jimmy.ambient", which never existed. So the switch always
// showed off while Jimmy kept starting. Now one name, and both old ones are removed.
const LOGIN_NAME = "Jimmy";
const LOGIN_ARGS = ["--autostart"];      // 1.0.12: the launcher knows a start came from this entry
const OLD_LOGIN_NAMES = ["electron.app.Jimmy", "dev.jimmy.ambient"];
// D85: what Windows really has. `openAtLogin` was false even with the entry there and working (real
// Electron, 2026-12-24: it doesn't match an entry that has a name and arguments), so the switch in
// Settings always read off. `launchItems` is right in all four states: on, turned off in Task
// Manager (`enabled: false`), on again, gone.
function loginEntry(app) {
  return (app.getLoginItemSettings({ path: process.execPath }).launchItems || []).find((i) => i.name === LOGIN_NAME) || null;
}
function loginItem(app, on) {
  const path = process.execPath;
  if (typeof on === "boolean") {
    for (const name of OLD_LOGIN_NAMES) app.setLoginItemSettings({ openAtLogin: false, path, name });
    app.setLoginItemSettings({ openAtLogin: on, path, args: LOGIN_ARGS, name: LOGIN_NAME });
  }
  return !!loginEntry(app)?.enabled;
}

module.exports = { news, newsSeen, newer, enabled, pending, check, apply, download, dataDir, loginItem, loginEntry, REPO };

if (require.main === module) {          // node overlay/updater.cjs: self-check of the comparison
  const assert = require("assert");
  assert(newer("1.0.1", "1.0.0") && newer("v1.2.10", "1.2.9") && newer("2.0", "1.9.9"));
  assert(!newer("1.0.0", "1.0.0") && !newer("1.0.0", "1.0.1") && !newer("1.0.0-beta", "1.0.0"));
  console.log("updater ok");
}
