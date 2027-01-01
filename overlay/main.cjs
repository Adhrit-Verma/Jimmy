// Jimmy overlay: Electron main process (Stage 4, D23).
//
// One transparent, click-through, always-on-top window over the primary display's
// work area: a pill at top-centre, cards at top-right. It never takes focus and has
// no taskbar entry. Only this process talks to the Python API (127.0.0.1 + token);
// the page has no network access and no Node, just the small bridge in preload.cjs.
//
// Flags: --demo (fake cards, no Python needed)  --snapshot <file.png> (render, save, quit)
//        --timeline [--insights|--memory|--settings|--helpview]; with --demo the tabs get invented data
const { app, BrowserWindow, Menu, clipboard, screen, shell, ipcMain, globalShortcut } = require("electron");
const fs = require("fs");
const path = require("path");

// 1.0.9: an error nobody caught used to show Electron's "A JavaScript error occurred in the
// main process" box. Log it to <data>\logs\crash.log (the report and the stats count it) and go on.
// D96: the pipe to Python closing (EPIPE) made console.log itself the next uncaught error, for ever: one
// night's crash.log was 660 MB. Nothing printed to a closed pipe is a crash; a repeat is written once; 1 MB is the most.
const CRASH_MAX = 1_000_000;
let lastCrash = "";
for (const s of [process.stdout, process.stderr]) s.on("error", () => {});
function logCrash(kind, e) {
  if (e && (e.code === "EPIPE" || e.code === "ERR_STREAM_DESTROYED")) return;
  const what = `[electron ${kind}] ${(e && e.stack) || e}`;
  if (what === lastCrash) return;
  lastCrash = what;
  const line = `${new Date().toISOString()} ${what}\n`;
  try { console.log(line.trim()); } catch { /* no console */ }
  try {
    const data = require("./updater.cjs").dataDir();
    if (data) {
      const f = path.join(data, "logs", "crash.log");
      fs.mkdirSync(path.dirname(f), { recursive: true });
      if (fs.existsSync(f) && fs.statSync(f).size > CRASH_MAX) {        // keep the newest part
        const fd = fs.openSync(f, "r"), tail = Buffer.alloc(200_000);
        fs.readSync(fd, tail, 0, tail.length, fs.statSync(f).size - tail.length);
        fs.closeSync(fd);
        fs.writeFileSync(f, tail);
      }
      fs.appendFileSync(f, line);
    }
  } catch { /* nowhere to write: the console has it */ }
  if (process.argv.includes("--snapshot")) process.exit(1);   // a test run fails instead of hanging
}
process.on("uncaughtException", (e) => logCrash("uncaught", e));
process.on("unhandledRejection", (e) => logCrash("unhandled promise", e));

// D61: an installed Jimmy keeps Chromium's caches beside itself (the drive the user chose),
// in both modes (launcher and overlay), never in %APPDATA% on C:.
if (app.isPackaged) app.setPath("userData", path.join(path.dirname(process.execPath), "userdata"));

const API = process.env.JIMMY_OVERLAY_URL;
const TOKEN = process.env.JIMMY_OVERLAY_TOKEN;
const DEMO = process.argv.includes("--demo");
const snapAt = process.argv.indexOf("--snapshot");
const SNAPSHOT = snapAt > 0 ? process.argv[snapAt + 1] : null;
const delayAt = process.argv.indexOf("--snap-delay");
const SNAP_DELAY = delayAt > 0 ? Number(process.argv[delayAt + 1]) : 2600;
const HOTKEY = "Control+Alt+J";
const TIMELINE_HOTKEY = "Control+Alt+T";
const INSIGHTS_HOTKEY = "Control+Alt+I";
const CURTAIN_HOTKEY = "Control+Alt+L";   // D34: the privacy curtain, by hand
const OPEN_TIMELINE = process.argv.includes("--timeline");

// D61: the installed Jimmy.exe, started by the user (Start menu, desktop, sign-in), is the
// launcher: the onboarding the first time, then it starts Jimmy's Python and quits. Started
// by that Python with the API in its environment, it's the overlay, as before.
const SETUP_FLAGS = ["--onboarding", "--provision", "--self-test"];
if (!API && !DEMO && !SNAPSHOT && !OPEN_TIMELINE && (app.isPackaged || process.argv.some((a) => SETUP_FLAGS.includes(a)))) {
  require("./launcher.cjs")();
  return;
}

let win = null;
let timeline = null;
// D33: voice navigation ("next", "scroll down") goes to whichever Jimmy surface you
// were last shown: the overlay's answer, or the timeline window.
let target = "overlay";
let curtain = false;
let boundsTimer = null;
let quitting = false;

// Stage 5: the recall timeline. A normal, focusable window (unlike the overlay),
// frameless with its own drag bar, same page bundle at #timeline. D31: the same
// window has an Insights view (#insights), and can open at a moment (?ts=).
function openTimeline(view, params) {
  view = ["insights", "map", "memory", "settings", "help"].includes(view) ? view : "timeline";   // 1.0.7: help
  const p = params || {};
  const deep = {};                                   // only what the page understands
  if (Number.isFinite(Number(p.ts)) && p.ts) deep.ts = String(Number(p.ts));
  if (/^\d{4}-\d{2}-\d{2}$/.test(p.day || "")) deep.day = p.day;
  if (typeof p.q === "string" && p.q) deep.q = p.q.slice(0, 200);
  if (typeof p.find === "string" && p.find) deep.find = p.find.slice(0, 400);   // D92: the line to point at in that picture
  if (typeof p.filter === "string") deep.filter = p.filter.slice(0, 60);
  if (/^[a-z]+$/.test(p.page || "")) deep.page = p.page;                  // D85: a page of Settings
  if (p.news === "auto" || p.news === "asked") deep.news = p.news;        // D86: what's new
  target = "timeline";
  if (timeline && !timeline.isDestroyed()) {
    if (deep.news && timeline.isVisible()) deep.news = "asked";           // already open: closing the sheet leaves it open
    timeline.webContents.send("event", { type: "goto", view, ...deep });
    if (p.quietly) return (timeline.showInactive(), timeline);
    timeline.show();
    timeline.focus();
    return timeline;
  }
  timeline = new BrowserWindow({
    width: 1180, height: 760, minWidth: 820, minHeight: 540,
    frame: false,
    backgroundColor: "#0a0a0a",
    title: "Jimmy · Timeline",
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  const q = process.env.JIMMY_TIMELINE_QUERY;
  if (q && !deep.q) deep.q = q;
  const qs = new URLSearchParams(deep).toString();
  timeline.loadFile(path.join(__dirname, "dist", "index.html"), { hash: qs ? `${view}?${qs}` : view });
  timeline.once("ready-to-show", () => (p.quietly ? timeline.showInactive() : timeline.show()));
  // D86: right-click in a box: Paste. Electron has no such menu of its own.
  timeline.webContents.on("context-menu", (_e, c) => {
    if (c.isEditable) Menu.buildFromTemplate([{ role: "cut", enabled: c.editFlags.canCut }, { role: "copy", enabled: c.editFlags.canCopy },
      { role: "paste", enabled: c.editFlags.canPaste }, { type: "separator" }, { role: "selectAll" }]).popup({ window: timeline });
    else if (c.selectionText) Menu.buildFromTemplate([{ role: "copy" }]).popup({ window: timeline });
  });
  // Its page errors reach the log too, like the overlay's (D26); a blank Settings tab said nothing (D60).
  timeline.webContents.on("console-message", (e, ...args) => {
    const level = e.level ?? args[0];
    const message = e.message ?? args[1];
    if (level === "error" || level === "warning" || level >= 2) console.error(`[timeline page] ${message}`);
  });
  timeline.on("focus", () => { target = "timeline"; });
  timeline.on("close", (e) => {
    if (quitting) return;
    e.preventDefault();          // D38: keep it for next time (~0.5-1 s to rebuild)
    timeline.hide();
    target = "overlay";
  });
  timeline.on("closed", () => { target = "overlay"; });
  return timeline;
}

async function get(route, params) {
  if (!API) return DEMO ? demoGet(route, params) : null;
  const qs = new URLSearchParams(params || {}).toString();
  const res = await fetch(`${API}/${route}${qs ? `?${qs}` : ""}`, {
    headers: { Authorization: `Bearer ${TOKEN}` },
  });
  return res.ok ? res.json() : null;
}

// D92: map tiles for Jimmy's own map (OpenFreeMap: free, no key). The page has no network of its
// own; it asks for a square by number, only while the Map tab is open. Electron's cache keeps them.
let tileUrl = null, tileAsk = null;
async function mapTile(z, x, y) {
  if (![z, x, y].every(Number.isInteger) || z < 0 || z > 14 || x < 0 || y < 0 || x >= 2 ** z || y >= 2 ** z) return null;
  const { net } = require("electron");
  const load = (url, ms) => net.fetch(url, { signal: AbortSignal.timeout(ms) });
  try {
    tileAsk ||= load("https://tiles.openfreemap.org/planet", 8000).then((r) => r.json()).then((j) => {
      const u = String(j.tiles?.[0] || "");
      if (!u.startsWith("https://tiles.openfreemap.org/")) throw new Error("no tiles");
      tileUrl = u;
    });
    if (!tileUrl) await tileAsk;
    const r = await load(tileUrl.replace("{z}", z).replace("{x}", x).replace("{y}", y), 12_000);
    if (r.status === 204 || r.status === 404) return null;
    return r.ok ? Buffer.from(await r.arrayBuffer()) : undefined;
  } catch { if (!tileUrl) tileAsk = null; return undefined; }      // offline: asked again on the next look
}

// Only pages Jimmy saw in a browser's address bar, and only web links.
function openUrl(url) {
  if (typeof url === "string" && /^https?:\/\/[^\s]+$/i.test(url)) shell.openExternal(url);
}

// Curtain location + weather (cached 30 min, zero API keys, silent on offline failure).
let weatherCache = { at: 0, data: null };
let weatherInflight = false;
function wmoWeather(code) {
  if (code === 0) return { label: "Clear", icon: "clear" };
  if (code === 1 || code === 2) return { label: "Partly cloudy", icon: "partly" };
  if (code === 3) return { label: "Overcast", icon: "cloudy" };
  if (code === 45 || code === 48) return { label: "Fog", icon: "fog" };
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return { label: "Rain", icon: "rain" };
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return { label: "Snow", icon: "snow" };
  if (code >= 95) return { label: "Storm", icon: "storm" };
  return { label: "Cloudy", icon: "cloudy" };
}
function fetchCurtainWeather() {
  if (weatherCache.data && Date.now() - weatherCache.at < 30 * 60 * 1000) {
    if (win && !win.isDestroyed()) win.webContents.send("event", { type: "curtain_weather", weather: weatherCache.data });
    return;
  }
  if (weatherInflight || DEMO) return;
  weatherInflight = true;
  (async () => {
    try {
      const { net } = require("electron");
      let city = "", lat = null, lon = null;
      try {
        const r = await net.fetch("https://ipwho.is/", { signal: AbortSignal.timeout(5000) });
        const g = r.ok ? await r.json() : null;
        if (g && g.success !== false && Number.isFinite(g.latitude) && Number.isFinite(g.longitude)) {
          city = String(g.city || "");
          lat = g.latitude;
          lon = g.longitude;
        }
      } catch { /* fallback below */ }
      if (lat == null || lon == null) {
        const r = await net.fetch("https://get.geojs.io/v1/ip/geo.json", { signal: AbortSignal.timeout(5000) });
        const g = r.ok ? await r.json() : null;
        if (g && Number.isFinite(Number(g.latitude)) && Number.isFinite(Number(g.longitude))) {
          city = String(g.city || "");
          lat = Number(g.latitude);
          lon = Number(g.longitude);
        }
      }
      if (lat == null || lon == null) return;
      const wr = await net.fetch(
        `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code,is_day&timezone=auto`,
        { signal: AbortSignal.timeout(6000) },
      );
      if (!wr.ok) return;
      const wd = await wr.json();
      const cur = wd && wd.current;
      if (!cur || !Number.isFinite(cur.temperature_2m)) return;
      const info = wmoWeather(Number(cur.weather_code));
      const weather = {
        city,
        temp_c: cur.temperature_2m,
        label: info.label,
        icon: info.icon,
        is_day: cur.is_day ? 1 : 0,
      };
      weatherCache = { at: Date.now(), data: weather };
      if (win && !win.isDestroyed()) win.webContents.send("event", { type: "curtain_weather", weather });
    } catch { /* silent when offline */ }
    finally { weatherInflight = false; }
  })();
}

function send(event) {
  if (event.type === "vitals") {                     // D66: plus the overlay's own processes
    inGame = !!event.quiet;
    const ms = app.getAppMetrics();
    const cores = require("os").cpus().length || 1;
    event = { ...event, ui_cpu: Math.round((10 * ms.reduce((a, m) => a + (m.cpu?.percentCPUUsage || 0), 0)) / cores) / 10,
              ui_ram_mb: Math.round(ms.reduce((a, m) => a + (m.memory?.workingSetSize || 0), 0) / 1024) };
  }
  if (event.type === "open_view") return openTimeline(event.view, event);   // "Jimmy, open insights"
  if (event.type === "send_report") {                                       // D92: "send the report": the same as Settings -> Send now
    return sendReport(true).then((o) => send({ type: "toast", icon: "yes", text: o.report === "sent" ? "The report is with the developer."
      : `The report didn't go: ${o.report || o.error || "no answer"}. It's kept on this PC.` }));
  }
  if (event.type === "open_url") return openUrl(event.url);                  // "Jimmy, open that page"
  if (event.type === "copy") clipboard.writeText(String(event.text || "").slice(0, 20_000));   // drafts
  if (["answer_start", "open_evidence", "card"].includes(event.type)) target = "overlay";
  if (event.type === "presence" || event.type === "state") {
    const on = !!event.curtain;
    if (on !== curtain && win && !win.isDestroyed()) {
      curtain = on;
      // Down: cover the whole display, taskbar included. Up: back to the work area.
      const d = screen.getPrimaryDisplay();
      // 2.2.5: going up, only after the fade; resizing under it cut the fade off at the taskbar.
      clearTimeout(boundsTimer);
      if (on) win.setBounds(d.bounds);
      else boundsTimer = setTimeout(() => !win.isDestroyed() && win.setBounds(d.workArea), 450);
      if (on) fetchCurtainWeather();
    }
  }
  if (event.type === "close_all" && timeline && !timeline.isDestroyed()) timeline.close();   // D35
  // D41: the Memory tab follows changes made by voice.
  if (event.type === "voice_setup") return timeline && !timeline.isDestroyed() ? timeline.webContents.send("event", event) : undefined;   // D87
  if (event.type === "memory_changed" && timeline && !timeline.isDestroyed()) timeline.webContents.send("event", event);
  // D41: the virtual cursor. UI Automation gives physical pixels; the page draws in
  // DIPs, relative to the overlay window.
  if (event.type === "cursor" && Array.isArray(event.rect) && win && !win.isDestroyed()) {
    const [l, t, r, b] = event.rect;
    const d = screen.screenToDipRect(null, { x: l, y: t, width: r - l, height: b - t });
    const wb = win.getBounds();
    event = { ...event, box: [d.x - wb.x, d.y - wb.y, d.width, d.height] };
  }
  // D40: history was deleted. The timeline window only ever hides, so it still held the
  // deleted days and pictures; the next open builds it fresh.
  if (event.type === "data_changed" && timeline && !timeline.isDestroyed()) { timeline.destroy(); return; }
  // Navigation goes to the timeline only while you're in it; after you click back into
  // another app, "scroll down" means that app (D35).
  if (event.type === "ui" && target === "timeline" && timeline && !timeline.isDestroyed() && timeline.isFocused()) {
    return timeline.webContents.send("event", event);
  }
  if (win && !win.isDestroyed()) win.webContents.send("event", event);
}

// D68: Jimmy's Python is gone without closing us (a quit closes the overlay first): it crashed.
// The installed app starts itself again, at most 3 times an hour, so a crash loop ends.
function restartJimmy() {
  // D70: not while an update is being applied (its pending.json is marked tried): the patcher
  // stops Jimmy on purpose, and a Jimmy restarted under it held app.asar so the patch never
  // went in (the clean-machine test caught it). The update starts Jimmy again itself.
  let updating = false;
  try {
    const data = require("./updater.cjs").dataDir();
    updating = !!JSON.parse(fs.readFileSync(path.join(data, "cache", "update", "pending.json"), "utf8")).tried;
  } catch { /* no update in flight */ }
  if (app.isPackaged && !updating) {
    const f = path.join(app.getPath("userData"), "restarts.json");
    let times = [];
    try { times = JSON.parse(fs.readFileSync(f, "utf8")).filter((t) => Date.now() - t < 3600_000); } catch { /* first */ }
    if (times.length < 3) {
      try { fs.writeFileSync(f, JSON.stringify([...times, Date.now()])); } catch { /* still restart */ }
      const env = { ...process.env };
      delete env.JIMMY_OVERLAY_URL;                 // without these, Jimmy.exe is the launcher
      delete env.JIMMY_OVERLAY_TOKEN;
      require("child_process").spawn(process.execPath, [], { detached: true, stdio: "ignore", env }).unref();
    }
  }
  app.quit();
}

async function call(route, body) {
  if (DEMO && route === "settings_voice_setup" && body?.op === "start") setTimeout(() => send({ type: "voice_setup", mic: "Headset Microphone (Realtek(R) Audio)", ...(process.argv.includes("--done")
    ? { done: true, words: [20, 21], gain: 2 } : { step: 1, steps: 5, kind: "name", text: "Jimmy", need: 4, got: 2, level: 0.8, hint: "" }) }), 300);
  if (DEMO && (route === "pause" || route === "resume")) {
    const ms = body?.minutes > 0 ? body.minutes * 60_000 : 3650 * 86_400_000;
    send({ type: "state", paused: route === "pause", paused_until: route === "pause" ? Date.now() + ms : 0, cards: true, timers: [] });
  }
  if (DEMO || !API) return DEMO ? { ok: true } : null;
  const res = await fetch(`${API}/${route}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify(body || {}),
  });
  if (!res.ok) throw new Error(`${route}: HTTP ${res.status}`);
  const state = await res.json();
  if (!/^(settings|storage)/.test(route)) send({ type: "state", ...state });   // D60: Settings' replies aren't state
  return state;
}

// Server-Sent Events from Python, re-dialled if the connection drops. If Python is
// gone for good (capture stopped), the overlay quits with it.
async function listen() {
  let failures = 0;
  while (true) {
    try {
      const res = await fetch(`${API}/events`, { headers: { Authorization: `Bearer ${TOKEN}` } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      failures = 0;
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let cut;
        while ((cut = buf.indexOf("\n\n")) >= 0) {
          const chunk = buf.slice(0, cut);
          buf = buf.slice(cut + 2);
          for (const line of chunk.split("\n")) {
            if (line.startsWith("data: ")) {
              try { send(JSON.parse(line.slice(6))); } catch { /* ignore a malformed event */ }
            }
          }
        }
      }
    } catch {
      failures += 1;
    }
    if (failures > 10) return restartJimmy();      // ~15 s of nothing: capture has stopped
    await new Promise((r) => setTimeout(r, 1500));
  }
}

// D56/D57: --demo-ui <template> shows one Intelligent UI card on invented data, for a
// snapshot (README images are never real captures).
const demoUiAt = process.argv.indexOf("--demo-ui");
const DEMO_UI = demoUiAt > -1 ? process.argv[demoUiAt + 1] : null;
const DEMO_CARDS = {
  steps: { template: "steps", data: { title: "", steps: ["Type “carryminati” in the search box", "Press Enter",
    "Open the Videos tab"], status: ["done", "done", "running"], state: "running", auto: true } },
  choice: { template: "choice", data: { question: "Which one?", options: ["Search (box)", "Search (button)", "Search settings"] } },
  confirm: { template: "confirm", data: { what: "Close Spotify?", why: "", yes: "Do it", no: "Cancel" } },
  table: { template: "table", data: { title: "Trains to Pune tomorrow", columns: ["Train", "Leaves", "Arrives", "Fare"],
    rows: [["Deccan Queen", "17:10", "20:25", "₹ 245"], ["Intercity", "06:40", "09:57", "₹ 180"],
           ["Pragati", "16:25", "19:50", "₹ 210"]] } },
  checklist: { template: "checklist", data: { title: "Clear the DNS cache", items: ["Open Terminal as admin",
    "Run ipconfig /flushdns", "Restart the browser"] } },
  chart: { template: "chart", data: { title: "This week", unit: "h", bars: [{ label: "VS Code", value: 14.5 },
    { label: "Chrome", value: 9 }, { label: "Discord", value: 3.2 }, { label: "Spotify", value: 1 }] } },
  list: { template: "list", data: { title: "Reminders", items: [{ text: "Call the bank", note: "today 17:00" },
    { text: "Submit the form", note: "Fri" }], more: 0 } },
};
const DEMO_SAY = { steps: "", choice: "Which one: “Search (box)”, “Search (button)” or “Search settings”?",
  confirm: "Close Spotify? Careful: that may not be undoable.", table: "Three trains tomorrow; the Deccan Queen is fastest.",
  checklist: "Three steps; tick them off as you go.", chart: "Mostly VS Code this week.", list: "You have two reminders." };

// D66: --demo-ui dock: the status dock open, on invented readings.
function demoDock(failing, mode = "downloading") {
  send({ type: "state", paused: false, paused_until: 0, cards: true, timers: [] });
  const cpus = [3.1, 4.4, 2.2, 6.8, 12.5, 9.1, 4.2, 3.3, 2.9, 5.5, 18.2, 7.4, 3.8, 2.4, 3.0];
  let i = 0;
  const vitals = () => send({ type: "vitals", cpu: cpus[i++ % cpus.length], ram_mb: 1840, listen_until: Date.now() + 31_000,
    nav_until: Date.now() + 12_000, mic: { on: true, paused: false, call: [] },
    camera: { on: true, state: "present", why: "you're using the PC", contact: false, faces: 1, mode: "idle", holding: false,
      next_check_s: 240 },
    capture: { paused: false, curtain: false, frames: 214 },
    brain: { model: "gemini-3.8-flash", answered: "gemini-3.5-flash-lite", online: true,
      answered_at: Date.now() - (failing ? 600_000 : 40_000),
      error: "gemini-3.8-flash: 503 high demand", error_at: Date.now() - 95_000, fallbacks: 3 } });
  for (let k = 0; k < 14; k++) vitals();
  setInterval(vitals, 2000);
  setTimeout(() => win && !win.isDestroyed() && win.webContents.send("event",
    mode === "ready" ? { type: "update", phase: "ready", version: "2.1.0", latest: "2.2.0", checked: Date.now() - 60_000 }
    : mode === "idle" ? { type: "update", phase: "uptodate", version: "2.2.0", latest: "2.2.0", checked: Date.now() - 120_000 }
    : { type: "update", phase: "downloading", version: "2.1.0", latest: "2.2.0", progress: 0.62, checked: Date.now() - 60_000 }), 800);
  send({ type: "dock", open: true });
}

// 1.0.7: invented data for the timeline window's tabs under --demo (snapshots of Insights, Settings, Memory).
function demoGet(route, params) {
  const day = new Date(); day.setHours(0, 0, 0, 0);
  const at = (h, m) => day.getTime() + (h * 60 + m) * 60_000;
  if (route === "insights") {
    const plan = [["VS Code", 9, 5, 10, 40], ["Chrome", 10, 40, 11, 20], ["VS Code", 11, 20, 12, 50], ["Discord", 12, 50, 13, 10],
      ["Chrome", 14, 0, 15, 5], ["Claude", 15, 5, 15, 50], ["VS Code", 15, 50, 17, 30], ["Spotify", 17, 30, 17, 45], ["Chrome", 17, 45, 18, 20]];
    const runs = plan.map(([app, h0, m0, h1, m1]) => ({ app, start: at(h0, m0), end: at(h1, m1) }));
    const tot = {}, hours = Array.from({ length: 24 }, () => ({}));
    for (const r of runs) {
      tot[r.app] = (tot[r.app] || 0) + r.end - r.start;
      for (let t = r.start; t < r.end; t += 60_000) { const h = new Date(t).getHours(); hours[h][r.app] = (hours[h][r.app] || 0) + 60_000; }
    }
    const apps = Object.entries(tot).sort((a, b) => b[1] - a[1]).map(([app, ms]) => ({ app, ms }));
    const active = apps.reduce((s, a) => s + a.ms, 0);
    const week = [6, 5, 4, 3, 2, 1, 0].map((k) => {
      const d = new Date(day.getTime() - k * 864e5);
      return { day: d.toLocaleDateString("sv"), label: d.toLocaleDateString([], { weekday: "short" }),
        hours: Array.from({ length: 24 }, (_, h) => (h >= 9 && h <= 18 && (h + k) % 5 ? (20 + ((h * 7 + k * 3) % 40)) * 60_000 : 0)) };
    });
    return { day: day.toLocaleDateString("sv"), days: [day.toLocaleDateString("sv")], active_ms: active, apps, runs, hours,
      first: runs[0].start, last: runs[runs.length - 1].end, switches: 8, longest: { app: "VS Code", start: at(15, 50), end: at(17, 30), ms: 100 * 60_000 },
      titles: [{ app: "VS Code", title: "agent.py — Jimmy", ms: 150 * 60_000 }, { app: "Chrome", title: "Gemini API pricing", ms: 48 * 60_000 },
        { app: "Claude", title: "Plan the 1.0.7 release", ms: 45 * 60_000 }],
      words: 18_420, faces: 3, speech: { ms: 23 * 60_000, segments: 61 }, commands: 14, cards: { shown: 4, dismissed: 1 }, gap_s: 300, week,
      takeaway: "A focused day: VS Code held you for 1h 40m from 15:50, your longest stretch this week.",
      compare: { yesterday_ms: active - 52 * 60_000, week_avg_ms: active + 18 * 60_000 } };
  }
  if (route === "map" || route === "map_do") {                                       // D92: a real plan of a public place
    const p = path.join(__dirname, "..", "tests", "eval", "demo_map.json");
    const all = JSON.parse(fs.readFileSync(p, "utf8")), now = all[params?.tool || (process.argv.find((a) => a.startsWith("--map=")) || "--map=plan_trip").slice(6)] || null;
    return route === "map" ? { now, home: null, trips: [all.plan_trip] } : { said: now?.said || "", view: now };
  }
  const demoShot = path.join(__dirname, "..", "tests", "eval", "demo_page.png");      // D92: an invented page
  if (route === "thumb") return { data: `data:image/png;base64,${fs.readFileSync(demoShot).toString("base64")}` };
  if (route === "timeline") return { day: day.toLocaleDateString("sv"), days: [day.toLocaleDateString("sv")], frames: Array.from({ length: 14 }, (_, i) => ({
    id: i + 1, ts: at(9, 5 + i * 7), name: i % 5 === 3 ? "Spotify" : i % 3 ? "Chrome" : "VS Code", title: "Course page: Field biology", thumb_path: "demo.png", face_count: 0, url: "https://example.org/course" })) };
  if (route === "frame") return { lines: ["Field notebooks are due on Friday, 8 January at 5 pm.", "The reading for next week is chapter four, on pond life.",
    "Bring boots: we meet at the north gate, not at the lab.", "Two places are left on the spring trip."], text: [{ text: Array.from({ length: 46 }, (_, i) => `Menu item ${i + 1}`).join("\n") }], speech: [] };
  if (route === "find") return { boxes: String(params?.text || "").split("\n").map((t) => t.startsWith("Field") ? [0.215, 0.408, 0.41, 0.05] : t.startsWith("The reading") ? [0.215, 0.496, 0.46, 0.05]
    : t.startsWith("Bring") ? [0.215, 0.584, 0.43, 0.05] : null) };
  if (route === "settings_hearing") return { using: "Microphone Array (AMD Audio Device)", profile: {}, last: { why: "", level: 900 }, deaf: "", device: "cuda", mic: "", default_mic: "Microphone Array (AMD Audio Device)",
    mics: ["Microphone Array (AMD Audio Device)", "Headset Microphone (Realtek(R) Audio)"], heard: { text: "Jimmy, lift the curtain.", at: Date.now() - 9000 },
    job: { id: "large-v3-turbo", done: 6.1e8, total: 1.62e9 }, models: [
      { id: "large-v3-turbo", name: "Whisper large-v3 turbo", about: "Quick, and nearly as good. Wants an NVIDIA GPU.", bytes: 1.62e9, installed: true, using: true, update: true },
      { id: "large-v3", name: "Whisper large-v3", about: "The most accurate, best from across the room. Wants an NVIDIA GPU with 6 GB.", bytes: 3.09e9, installed: false },
      { id: "small", name: "Whisper small", about: "Lighter, and fine on the processor. Misses more words.", bytes: 4.86e8, installed: false }] };
  if (route === "settings_voices") return { voices: [{ id: "j", name: "Jimmy", mine: true, about: "a warm low baritone, composed" },
    { id: "g", name: "George", about: "male, british, warm" }, { id: "s", name: "Sarah", about: "female, american, confident" },
    { id: "d", name: "Daniel", about: "male, british, formal" }] };
  const DEMO_BRAIN = { checking: false, refused: { nvidia: "it doesn't accept the key" }, order: [{ provider: "groq", model: "openai/gpt-oss-120b", secs: 0.7 },
    { provider: "gemini", model: "gemini-3.1-flash-lite", secs: 1.3 }, { provider: "groq", model: "qwen/qwen3.8-27b", secs: 0.9 }, { provider: "gemini", model: "gemini-3.5-flash-lite", secs: 2.4 }, { provider: "local", model: "jimmy-local", secs: null }],
    offline: { name: "Ternary Bonsai 2 4B", about: "Decides cards, answers and looks at your screen when no online model can. Fits beside the speech model.", bytes: 1578998144, using: false,
      job: process.argv.includes("--demo-job") ? { done: 6.1e8, total: 1578998144 } : null } };
  if (route === "settings_brain") return DEMO_BRAIN;
  if (route === "storage") return { data_dir: "D:\\JimmyData", installed: true, encrypted: true, can_restart: true, voice_error: "",
    keys: { gemini: "jimmy", nvidia: "windows", groq: "jimmy", openrouter: "", openai: "", elevenlabs: "jimmy" }, brain: DEMO_BRAIN, bytes: { total: 7.4e9, captures: 2.1e9, thumbnails: 3.2e9,
    models: 1.6e9, runtime: 0.4e9, memory: 0.02e9, logs: 0.01e9 }, settings: { retention_days: 90, storage_cap_gb: 50, profile: "balanced",
    webcam: true, camera_mode: "idle", curtain_after_s: 300, local_ai: false, auto_update: true, gpu_release_away_s: 600,
      provider: "gemini", voice: "elevenlabs", eleven_voice: "j", eleven_voice_name: "Jimmy" } };
  if (route === "memory") return { reminders: [{ id: 1, text: "Call the bank", due_ts: at(17, 0) }], goals: [{ id: 1, text: "Ship 1.0.7", state: "open" }],
    memories: [{ id: 1, text: "Standup is at 10:30" }], wiki: [],
    brain: JSON.parse(fs.readFileSync(path.join(__dirname, "..", "tests", "eval", "demo_brain.json"), "utf8")) };
  return null;
}

function demoUi(name) {
  if (name === "dock" || name === "dock-error" || name === "dock-ready" || name === "dock-idle") {
    const mode = name === "dock-ready" ? "ready" : name === "dock-idle" ? "idle" : "downloading";
    return demoDock(name === "dock-error", mode);
  }
  if (name === "curtain") {
    const svgArt = `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240" viewBox="0 0 240 240">
      <defs>
        <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#1e1b4b"/>
          <stop offset="48%" stop-color="#f43f5e"/>
          <stop offset="78%" stop-color="#fb923c"/>
          <stop offset="100%" stop-color="#0f766e"/>
        </linearGradient>
        <radialGradient id="sun" cx="50%" cy="54%" r="36%">
          <stop offset="0%" stop-color="#fef08a"/>
          <stop offset="55%" stop-color="#fb7185" stop-opacity="0.7"/>
          <stop offset="100%" stop-color="#1e1b4b" stop-opacity="0"/>
        </radialGradient>
      </defs>
      <rect width="240" height="240" fill="url(#sky)"/>
      <circle cx="120" cy="116" r="88" fill="url(#sun)"/>
      <circle cx="120" cy="116" r="38" fill="#fde047"/>
      <path d="M0 164 Q60 132 120 156 T240 148 L240 240 L0 240 Z" fill="#0d9488"/>
      <path d="M0 186 Q72 162 140 184 T240 176 L240 240 L0 240 Z" fill="#134e4a"/>
      <rect x="0" y="152" width="240" height="3" fill="rgba(255,255,255,0.28)"/>
    </svg>`;
    const art = `data:image/svg+xml;base64,${Buffer.from(svgArt).toString("base64")}`;
    send({ type: "state", paused: false, paused_until: 0, cards: true, timers: [] });
    send({ type: "presence", state: "present", curtain: true, manual: true, contact: false, why: "" });
    send({
      type: "curtain_weather",
      weather: { city: "New Delhi", temp_c: 22, label: "Clear", icon: "clear", is_day: 0 },
    });
    send({
      type: "curtain_media",
      media: {
        app: "Spotify", is_spotify: true, status: "playing",
        title: "Midnight City", artist: "M83", album: "Hurry Up, We're Dreaming",
        position_s: 124, duration_s: 243, art, accent: [251, 113, 133],
      },
    });
    let step = 0;
    const pulse = () => {
      const t = step++ * 0.18;
      const beat = step % 12 === 2;
      const bass = beat ? 0.92 : 0.42 + 0.24 * Math.abs(Math.sin(t));
      const mid = 0.34 + 0.28 * Math.abs(Math.sin(t * 1.3 + 0.8));
      const high = 0.26 + 0.24 * Math.abs(Math.cos(t * 1.9));
      send({ type: "curtain_audio", active: true, level: Math.min(1, bass * 0.65 + mid * 0.35), bass, mid, high, beat });
    };
    pulse();
    setInterval(pulse, 50);
    return;
  }
  send({ type: "state", paused: false, paused_until: 0, cards: true, timers: [] });
  if (name === "model") {         // D96: who is asked, the switch to another, and who answered
    send({ type: "thinking" });
    send({ type: "model", name: "Gemini 3.5 Flash Lite", by: "Google" });
    setTimeout(() => send({ type: "model", name: "Qwen4 35B", by: "NVIDIA" }), 1000);
    if (process.argv.includes("--snap-end")) setTimeout(() => send({ type: "toast", icon: "say", text: "Church Street is 4.2 km away, about 18 min by car.", model: "Qwen4 35B" }), 2000);
    return;
  }
  if (name === "question") {      // D96: a question lives on the pill
    send({ type: "confirm", text: "Empty the Recycle Bin? 14 items, 1.2 GB.", yes: true });
    return;
  }
  if (name === "menu") {          // 1.0.7: the pill's hover menu and its "Try saying" row
    send({ type: "state", paused: false, paused_until: 0, cards: true, timers: [{ id: 1, text: "tea, 10 min timer", due: Date.now() + 422_000 }] });
    setTimeout(() => {
      const w = win.getBounds().width;
      win.webContents.sendInputEvent({ type: "mouseMove", x: Math.round(w / 2), y: 24 });
    }, 900);
    return;
  }
  if (name === "steps") { send({ type: "steps", ui: DEMO_CARDS.steps }); return; }
  const id = "demo-ui";
  send({ type: "answer_start", id, question: "Jimmy, " + { choice: "click search", confirm: "close spotify",
    table: "trains to pune tomorrow?", checklist: "how do I clear the DNS cache?", chart: "how was my week?",
    list: "what are my reminders?" }[name], source: "voice", mode: ["choice", "confirm"].includes(name) ? "ask" : "chat", history: [] });
  send({ type: "answer_evidence", id, mode: ["choice", "confirm"].includes(name) ? "ask" : "chat", evidence: [] });
  send({ type: "answer_delta", id, text: DEMO_SAY[name] });
  send({ type: "answer_end", id, awaiting: ["choice", "confirm"].includes(name) });
  send({ type: "answer_ui", id, ui: DEMO_CARDS[name] });
}

function demo() {
  if (DEMO_UI) return demoUi(DEMO_UI);
  const lines = [
    { kind: "RECALL", line: "Same UI/UX resume you read two days ago", at: Date.now() - 2 * 864e5 - 3 * 3600e3,
      detail: "You had it open for 12 min in Chrome, next to the job form." },
    { kind: "DEADLINE", line: "Form due Friday 5 Dec, 17:00", at: Date.now() - 20 * 60_000,
      detail: "Seen in Chrome · “Applications close Friday at 5 pm”" },
    { kind: "FOCUS", line: "Back to: apply for jobs and review", detail: "You've been on YouTube for 14 min since saying it." },
  ];
  send({ type: "state", paused: false, paused_until: 0, cards: true,
         timers: [{ id: 1, text: "check the oven, 10 min timer", due: Date.now() + 9 * 60_000 + 42_000 }] });
  send({ type: "presence", state: "present", curtain: false, contact: true });   // D39: looking at Jimmy
  let i = 0;
  const next = () => send({ type: "card", id: ++i, ts: Date.now(), ...lines[(i - 1) % lines.length] });
  setTimeout(next, 600);
  setTimeout(next, 1400);
  if (!SNAPSHOT) setInterval(next, 9000);
}

app.whenReady().then(() => {
  const { workArea } = screen.getPrimaryDisplay();
  win = new BrowserWindow({
    ...workArea,
    transparent: true,
    frame: false,
    resizable: false,
    movable: false,
    skipTaskbar: true,
    focusable: false,          // never steals focus from what the user is doing
    hasShadow: false,
    alwaysOnTop: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  win.setAlwaysOnTop(true, "screen-saver");
  win.setIgnoreMouseEvents(true, { forward: true }); // click-through until the pointer is on UI
  // D86: while the pointer is on Jimmy this window takes clicks, and Chromium apps (Chrome, Discord,
  // VS Code, Spotify) then took it for a solid window covering them and stopped drawing: 62 → 0
  // frames a second. A window with a piece cut out is never "covering", so one corner pixel goes.
  const notch = () => { const [w, h] = win.getSize(); win.setShape([{ x: 0, y: 1, width: w, height: h - 1 }, { x: 1, y: 0, width: w - 1, height: 1 }]); };
  notch();
  win.on("resize", notch);
  win.loadFile(path.join(__dirname, "dist", "index.html"));
  // Page errors surface in the `ambient run` terminal instead of vanishing (D26:
  // a render error once blanked the whole overlay and nothing said why).
  win.webContents.on("console-message", (e, ...args) => {
    const level = e.level ?? args[0];
    const message = e.message ?? args[1];
    if (level === "error" || level === "warning" || level >= 2) console.error(`[overlay page] ${message}`);
  });
  // D68: a crashed page used to stay blank until Jimmy was restarted by hand.
  win.webContents.on("render-process-gone", (_e, d) => {
    catchMouse(null);
    console.error(`[overlay page] crashed: ${d.reason}; reloading`);
    if (d.reason !== "clean-exit" && !win.isDestroyed()) setTimeout(() => !win.isDestroyed() && win.reload(), 1000);
  });

  win.webContents.once("did-finish-load", () => {
    win.showInactive();
    if (DEMO || !API) demo();
    else listen();
    if (SNAPSHOT && !OPEN_TIMELINE) {
      win.webContents.executeJavaScript(`window.__errs=[];addEventListener('error',e=>__errs.push(String(e.message)));
        addEventListener('unhandledrejection',e=>__errs.push('rejection: '+String(e.reason)));`);
      setTimeout(async () => {
        const probe = await win.webContents.executeJavaScript(
          `JSON.stringify({root: document.getElementById('root').innerHTML.length, errs: window.__errs,
            visible: document.visibilityState})`);
        console.error(`[snapshot] ${probe} window visible=${win.isVisible()}`);
        const img = await win.webContents.capturePage();
        fs.writeFileSync(SNAPSHOT, img.toPNG());
        app.quit();
      }, SNAP_DELAY);
    }
  });

  // D65: only on a change; every hover in and out of a child used to re-set the full-screen
  // window's hit-testing, which made the overlay sluggish.
  // D86: the page says which rectangle the pointer is on (pointer.js), again and again while it is.
  // This side checks the real cursor too, so a busy or broken page can't keep the screen.
  let overUi = false, area = null, outside = 0;
  const catchMouse = (rect) => {
    area = rect;
    outside = 0;
    if (!!rect === overUi || win.isDestroyed()) return;
    overUi = !!rect;
    win.setIgnoreMouseEvents(!overUi, { forward: true });
  };
  ipcMain.on("pointer-over-ui", (_e, rect) => catchMouse(Array.isArray(rect) && rect.length === 4 && rect.every(Number.isFinite) ? rect : null));
  setInterval(() => {
    if (!overUi || win.isDestroyed()) return;
    const p = screen.getCursorScreenPoint(), b = win.getBounds(), x = p.x - b.x, y = p.y - b.y;
    const on = x >= area[0] - 8 && y >= area[1] - 8 && x <= area[2] + 8 && y <= area[3] + 8;
    outside = on ? 0 : outside + 1;
    if (outside >= 2) catchMouse(null);
  }, 150);
  ipcMain.handle("api", (_e, route, body) => call(route, body));
  // D60: Settings. Start with Windows (HKCU Run, the packaged exe only), the data folder,
  // and the onboarding again (change the profile, repair).
  ipcMain.handle("login-item", (_e, on) => {
    if (DEMO) return on !== false;
    if (!app.isPackaged) return null;
    const upd = require("./updater.cjs");
    if (typeof on === "boolean") {
      // D72: saved where the launcher reads it at every start, or it switched itself back on
      call("settings", { changes: { start_with_windows: on } }).catch(() => {});
    }
    return upd.loginItem(app, on);
  });
  ipcMain.on("open-data", (_e, dir) => {
    if (typeof dir !== "string") return;
    // 1.0.10: "See what's sent" did nothing until the first summary made its folder
    const data = require("./updater.cjs").dataDir();
    if (!fs.existsSync(dir) && data && path.resolve(dir).startsWith(path.resolve(data))) fs.mkdirSync(dir, { recursive: true });
    if (fs.existsSync(dir)) shell.openPath(dir);
  });
  ipcMain.on("run-setup", () => {
    if (!app.isPackaged) return;
    require("child_process").spawn(process.execPath, ["--onboarding"], { detached: true, stdio: "ignore",
      env: Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("JIMMY_OVERLAY"))) }).unref();
  });
  ipcMain.handle("get", (_e, route, params) => get(route, params));
  ipcMain.handle("tile", (_e, z, x, y) => mapTile(z, x, y));
  ipcMain.on("open-timeline", (_e, view, params) => openTimeline(view, params));
  ipcMain.on("copy", (_e, text) => clipboard.writeText(String(text).slice(0, 20_000)));
  ipcMain.on("open-url", (_e, url) => openUrl(url));
  // Typing a question (D25) is the one time the overlay may take focus; it gives
  // it back as soon as the question is sent or dismissed.
  const focusAsk = () => {
    win.setFocusable(true);          // only the keyboard: a click anywhere else still lands there (D86)
    win.focus();
    send({ type: "focus-ask" });
  };
  ipcMain.on("focus-ask", focusAsk);
  ipcMain.on("release-focus", () => {
    win.setFocusable(false);
    win.blur();
  });
  globalShortcut.register("Control+Alt+Space", focusAsk);
  ipcMain.on("close-window", (e) => BrowserWindow.fromWebContents(e.sender)?.close());
  globalShortcut.register(HOTKEY, () => call("toggle-pause"));
  globalShortcut.register(TIMELINE_HOTKEY, () => openTimeline());
  globalShortcut.register(INSIGHTS_HOTKEY, () => openTimeline("insights"));
  globalShortcut.register(CURTAIN_HOTKEY, () => call("curtain", { on: !curtain }).catch(() => {}));

  if (OPEN_TIMELINE) {
    const t = openTimeline(process.argv.includes("--insights") ? "insights" : process.argv.includes("--memory") ? "memory"
      : process.argv.includes("--settings") ? "settings" : process.argv.includes("--helpview") ? "help" : process.argv.some((a) => a.startsWith("--map")) ? "map" : "timeline",
      { page: (process.argv.find((a) => a.startsWith("--page=")) || "").slice(7), news: process.argv.includes("--news") ? "asked" : "",
        find: process.argv.includes("--find") ? "Field notebooks are due on Friday, 8 January at 5 pm." : "",
        ts: process.argv.includes("--find") ? new Date().setHours(10, 36, 0, 0) : 0 });
    if (SNAPSHOT) {
      t.webContents.once("did-finish-load", () => setTimeout(async () => {
        if (process.argv.includes("--snap-end")) {     // 1.0.7: the bottom of a long tab
          await t.webContents.executeJavaScript("document.querySelectorAll('[data-scroll]').forEach((e) => { e.scrollTop = e.scrollHeight; })");
          await new Promise((r) => setTimeout(r, 300));
        }
        const img = await t.webContents.capturePage();
        fs.writeFileSync(SNAPSHOT, img.toPNG());
        app.quit();
      }, 4000));
    }
  }
});

app.on("before-quit", () => { quitting = true; });
// D64: updates. The installed overlay checks GitHub Releases 10 minutes after start and every 6 h;
// a newer setup is downloaded and verified in the background, then one notification: click to
// update now, otherwise the launcher installs it the next time Jimmy starts.
// D66: the status dock shows every step (checking, downloading %, ready) and has "Check now" and
// "Update now"; the first check is 2 minutes after start. A development copy says so.
const update = { phase: app.isPackaged ? "idle" : "dev", version: app.getVersion(), checked: 0 };
let pendingUpdate = null;
function setUpdate(patch) {
  Object.assign(update, patch, patch.phase && patch.phase !== "downloading" ? { progress: undefined } : {});
  const msg = { type: "update", ...update };
  if (win && !win.isDestroyed()) win.webContents.send("event", msg);
  if (timeline && !timeline.isDestroyed()) timeline.webContents.send("event", msg);
}
if (app.isPackaged && API) {
  const updater = require("./updater.cjs");
  const { Notification } = require("electron");
  let told = "", busy = false;
  const install = () => {
    if (!pendingUpdate) return false;
    setUpdate({ phase: "installing" });
    updater.apply(pendingUpdate, updater.dataDir(), path.dirname(process.execPath));
    setTimeout(() => app.exit(0), 1200);           // the dock shows "installing" first
    return true;
  };
  const check = () => {
    if (busy) return;
    busy = true;
    const data = updater.dataDir();
    updater.check({ version: app.getVersion(), data, log: (s) => console.log(s), state: setUpdate }).then((p) => {
      setUpdate({ checked: Date.now() });
      pendingUpdate = p;
      if (!p || told === p.version || !Notification.isSupported()) return;
      told = p.version;
      const n = new Notification({ title: `Jimmy ${p.version} is ready`,
        body: "Click to update now (Jimmy restarts in a minute), or it installs the next time Jimmy starts." });
      n.on("click", install);
      n.show();
    }).catch((e) => {
      console.log(`[update] check failed: ${e.message}`);
      setUpdate({ phase: "error", error: "couldn't reach GitHub", checked: Date.now() });
    }).finally(() => { busy = false; });
  };
  ipcMain.on("update-check", check);
  ipcMain.on("update-now", install);
  app.whenReady().then(() => {
    app.setAppUserModelId("dev.jimmy.ambient");      // the toast's sender, as the Start menu shortcut names it
    setTimeout(check, 2 * 60 * 1000);
    setInterval(check, 6 * 60 * 60 * 1000);
  });
}
ipcMain.handle("update-state", () => ({ type: "update", ...update }));
// D86: after an update, "What's new" opens once: without taking the keyboard, and not over a game
// or the curtain.
let inGame = false;
if (app.isPackaged && API) app.whenReady().then(() => {
  const upd = require("./updater.cjs"), data = upd.dataDir(), v = app.getVersion();
  const due = data ? upd.news(data, v) : "";
  const show = () => {
    if (quitting) return;
    if (inGame || curtain) return setTimeout(show, 30_000);
    upd.newsSeen(data, v);
    openTimeline("timeline", { news: "auto", quietly: true });
  };
  if (due === "first") upd.newsSeen(data, v);
  else if (due) setTimeout(show, 6000);
});

// D72: "Help improve Jimmy". If the user opted in (settings share_stats), the daily summaries the
// Python side wrote (<data>\telemetry\*.json, numbers only, readable first) go to Jimmy's stats
// Worker in ONE request a day, then move to telemetry\sent\. Nothing is sent otherwise.
const STATS = "https://jimmy-stats.kafy-lookout-962026.workers.dev";
// 1.0.11: through Chromium's network stack (net.fetch), like a browser: Windows' proxy settings,
// its certificate store (an antivirus or company proxy that inspects HTTPS), IPv4/IPv6. Node's own
// https ignored all that and a send from the owner's PC ended in "socket hang up". Three tries.
async function post(url, body) {
  const { net } = require("electron");
  let last = "";
  for (let i = 0; i < 3; i++) {
    try {
      const r = await net.fetch(url, { method: "POST", body, signal: AbortSignal.timeout(30000),
        headers: { "Content-Type": "application/json", "User-Agent": "Jimmy" } });
      if (r.ok) return "";
      last = `HTTP ${r.status} ${(await r.text().catch(() => "")).slice(0, 60)}`.trim();
      if (r.status < 500 && r.status !== 429) break;     // refused: trying again won't change it
    } catch (e) {
      last = [e.name === "TimeoutError" ? "timed out" : e.message, e.cause?.code].filter(Boolean).join(" ");
    }
    console.log(`[stats] ${url.split("/").pop()} try ${i + 1}: ${last}`);
    await new Promise((ok) => setTimeout(ok, 2000 * (i + 1)));
  }
  return last;
}
// 1.0.10: what was sent last, for Settings ("Sent 3 days, 14:02" or why it failed).
function remember(data, what) {
  try {
    const f = path.join(data, "telemetry", "last.json");
    let cur = {};
    try { cur = JSON.parse(fs.readFileSync(f, "utf8")); } catch { /* first */ }
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, JSON.stringify({ ...cur, ...what }, null, 1));
  } catch { /* only a note */ }
}
// `force`: the user pressed "Send now" (their click is the consent; the switch need not be on).
async function sendStats(force = false) {
  const data = require("./updater.cjs").dataDir();
  if (!data) return { error: "no data folder" };
  let s = {};
  try { s = JSON.parse(fs.readFileSync(path.join(data, "settings.json"), "utf8").replace(/^\uFEFF/, "")); } catch { /* defaults */ }
  if (!s.share_stats && !force) return { error: "off" };
  const dir = path.join(data, "telemetry");
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => /^\d{4}-\d\d-\d\d\.json$/.test(f)).slice(-14); } catch { /* none yet */ }
  if (!files.length) return { days: 0 };
  let reports;
  try { reports = files.map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"))); } catch (e) { return { error: e.message }; }
  const err = await post(`${STATS}/v1/report`, JSON.stringify({ reports }));
  if (err) {
    console.log(`[stats] not sent: ${err}`);
    remember(data, { stats_error: err, stats_error_at: Date.now() });
    return { error: err };
  }
  try {
    fs.mkdirSync(path.join(dir, "sent"), { recursive: true });
    for (const f of files) fs.renameSync(path.join(dir, f), path.join(dir, "sent", f));
  } catch (e) { console.log(`[stats] sent, not moved: ${e.message}`); }
  console.log(`[stats] sent ${files.length} day(s)`);
  remember(data, { stats_at: Date.now(), stats_days: files.length, stats_error: "" });
  return { days: files.length };
}
ipcMain.handle("stats-last", () => {
  try { return JSON.parse(fs.readFileSync(path.join(require("./updater.cjs").dataDir(), "telemetry", "last.json"), "utf8")); }
  catch { return {}; }
});
// 1.0.10: Settings -> "Send now": Python writes today's numbers so far (and, if asked, the
// diagnostic report with the last requests); this process sends them. Returns what happened.
ipcMain.handle("stats-send", (_e, withReport) => sendReport(!!withReport));
async function sendReport(withReport) {
  if (DEMO || !API) return { error: "Jimmy isn't running" };
  let prep;
  try { prep = await call("settings_send", { report: !!withReport }); } catch (e) { return { error: e.message }; }
  const out = await sendStats(true);
  if (withReport && prep?.report) {
    const err = await post(`${STATS}/v1/diag`, JSON.stringify({ install: prep.install, version: prep.version, text: prep.report }));
    out.report = err ? `not sent: ${err}` : "sent";
    out.report_file = prep.report_file || "";        // 1.0.11: kept on disk either way
    const data = require("./updater.cjs").dataDir();
    if (data) remember(data, err ? { report_error: err, report_error_at: Date.now() } : { report_at: Date.now(), report_error: "" });
  }
  return out;
}
if (app.isPackaged && API) {
  app.whenReady().then(() => {
    setTimeout(sendStats, 5 * 60 * 1000);           // after Python has written yesterday's (1 min in)
    setInterval(sendStats, 60 * 60 * 1000);         // 1.0.10: hourly: sends only when a day is waiting
  });
}

app.on("will-quit", () => globalShortcut.unregisterAll());
app.on("window-all-closed", () => app.quit());
