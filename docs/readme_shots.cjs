// The README's pictures, taken from the real thing (headless Edge, invented data only):
//   node docs/readme_shots.cjs site     the website's own scenes, played and recorded -> docs/img/readme-*.gif (needs ffmpeg)
//   node docs/readme_shots.cjs app      the overlay on an invented desktop -> docs/img/*.png (build overlay/ first)
// One at a time: with two browsers running, both stop drawing frames.
// The timeline window's tabs come from Electron: electron . --demo --timeline --insights|--find|--memory|--map --snapshot x.png
const { spawn, execFileSync } = require("child_process"), http = require("http"), path = require("path"), fs = require("fs"), os = require("os");
const root = path.resolve(__dirname, ".."), out = path.join(__dirname, "img"), what = process.argv[2];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "jimmy-shots-")), PORT = 9397, WEB = 8397;
const zz = (ms) => new Promise((r) => setTimeout(r, ms));
const MIME = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".png": "image/png", ".svg": "image/svg+xml", ".mp4": "video/mp4" };
const web = http.createServer((q, s) => {
  let f = path.join(root, "site", decodeURIComponent(q.url.split("?")[0])); if (f.endsWith(path.sep)) f += "index.html";
  fs.readFile(f, (e, b) => { s.writeHead(e ? 404 : 200, { "Content-Type": MIME[path.extname(f)] || "application/octet-stream" }); s.end(b); });
}).listen(WEB, "127.0.0.1");
const edge = spawn("C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", ["--headless=new", `--remote-debugging-port=${PORT}`,
  "--allow-file-access-from-files", "--hide-scrollbars", "--user-data-dir=" + path.join(tmp, "profile"), "about:blank"], { stdio: "ignore" });
let code = 0;
const done = async () => { edge.kill(); web.close(); await zz(600); try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); } catch {} process.exit(code); };

(async () => {
  const list = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).filter((x) => x.type === "page");
  for (let i = 0, ok; i < 40 && !ok; i++) { await zz(250); ok = await list().catch(() => null); }
  let ws, id = 0, cast = null; const wait = {};
  const cdp = (method, params = {}) => new Promise((r) => { wait[++id] = r; ws.send(JSON.stringify({ id, method, params })); });
  // A fresh tab for every picture: after a few navigations in one tab, headless Edge stops drawing frames.
  const tab = async (width, height, k) => {
    const old = await list(), t = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: "PUT" })).json();
    for (const x of old) await fetch(`http://127.0.0.1:${PORT}/json/close/${x.id}`);
    ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r) => ws.onopen = r);
    ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.method === "Page.screencastFrame") cast?.(d.params); if (d.method === "Runtime.exceptionThrown") { code = 1; console.log("PAGE ERROR", d.params.exceptionDetails.exception?.description); } wait[d.id]?.(d.result || d); };
    await cdp("Page.enable"); await cdp("Runtime.enable"); await cdp("Page.bringToFront");
    await cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: k, mobile: false });
  };
  const js = async (e) => (await cdp("Runtime.evaluate", { expression: e, returnByValue: true, awaitPromise: true })).result?.value;
  const shot = async (clip) => Buffer.from((await cdp("Page.captureScreenshot", { format: "png", ...(clip && { clip: { ...clip, scale: 1 } }) })).data, "base64");

  if (what === "site") {
    // Plays `script` in the page and keeps every frame with the time it was really shown for.
    const film = async (name, H, sel, script, ms, hold) => {
      await tab(1280, H, 1); await cdp("Page.navigate", { url: `http://127.0.0.1:${WEB}/` });
      await zz(700); await js("document.fonts.ready.then(()=>1)");
      if (sel) { await js(`document.documentElement.style.scrollBehavior='auto';window.scrollTo(0,document.querySelector('${sel}').offsetTop)`); await zz(150); }
      const dir = path.join(tmp, name); fs.mkdirSync(dir);
      const at = []; let t0 = 0, was = "";
      // Headless Edge stops drawing when it thinks nothing moves: an unseen pixel that always does. Equal frames are dropped.
      await js(`{const d=document.createElement('i');d.style.cssText='position:fixed;right:0;bottom:0;width:1px;height:1px;opacity:.001;background:#000';document.body.append(d);let n=0;const f=()=>{d.style.transform='translateX('+(-(n++%2))+'px)';requestAnimationFrame(f)};f()}`);
      cast = ({ data, metadata, sessionId }) => { cdp("Page.screencastFrameAck", { sessionId }); const now = metadata.timestamp * 1000; t0 ||= now;
        if (data === was || (at.length && now - at.at(-1) - t0 < 38)) return; was = data; at.push(now - t0); fs.writeFileSync(path.join(dir, at.length + ".png"), Buffer.from(data, "base64")); };
      await cdp("Page.startScreencast", { format: "png", everyNthFrame: 1 });
      js(`(async()=>{const zz=(ms)=>new Promise(r=>setTimeout(r,ms));${script}})()`); await zz(ms);
      const last = await shot(); await cdp("Page.stopScreencast"); cast = null; fs.writeFileSync(path.join(dir, at.length + ".png"), last);
      const times = at.map((x, i) => `file '${i + 1}.png'\nduration ${(((at[i + 1] ?? x + hold) - x) / 1000).toFixed(3)}`).join("\n") + `\nfile '${at.length}.png'\n`;
      fs.writeFileSync(path.join(dir, "list.txt"), times);
      const gif = path.join(out, `readme-${name}.gif`);
      execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-i", path.join(dir, "list.txt"), "-fps_mode", "vfr", "-filter_complex",
        "split[a][b];[a]palettegen=max_colors=128:stats_mode=full[p];[b][p]paletteuse=dither=none:diff_mode=rectangle", "-loop", "0", gif]);
      console.log(name, at.length, "frames", (fs.statSync(gif).size / 1024).toFixed(0), "KB");
    };
    await film("hero", 660, "", "", 5600, 3500);
    await film("task", 660, ".hands", "await zz(6900);document.querySelector('.card .btn.light').click()", 9200, 1800);
    await film("quiet", 760, ".quiet", `const t=document.querySelectorAll('.tile');await zz(700);t[0].click();await zz(2600);t[1].click();await zz(2400);t[3].click()`, 7600, 3000);
    return done();
  }

  // ---- the overlay, on a desktop with an invented page ----
  const page = (bar, body) => `<div style="position:absolute;inset:0;background:#CFE4F2;font:17px/1.55 'Segoe UI Variable Text','Segoe UI',sans-serif;color:#10131A">
    <div style="position:absolute;inset:56px 90px 44px;background:#fff"><div style="height:36px;background:#E3E8EC;padding:0 16px;font-size:14px;line-height:36px;color:#4a5563">${bar}</div>
    <div style="width:440px;margin:44px 0 0 316px">${body}</div></div></div>`;
  const h = (s) => `<h1 style="font:600 34px/1.2 'Segoe UI Variable Display','Segoe UI',sans-serif;margin:0 0 14px">${s}</h1>`, p = (s) => `<p style="margin:0 0 16px">${s}</p>`;
  const fellow = h("Northwind Fellowship") + p("Twelve months, paid, for people who build things in public. You keep your own project.") + p("Send two pages and one thing you made. <b>Applications close Friday 9 October, 18:00.</b> Interviews run the week after.") + p("Questions go to the programme office. We answer all of them, slowly.");
  const pages = { fellow: page("northwind.example/fellowship", fellow),
    plan: page("Notes · This week", h("This week") + p("Finish the fellowship essay") + p("Ask Ravi and Sam for references") + p("Read: designing calm technology") + p("Standup is at 10:30, video on")) };
  await tab(1280, 720, 1);
  await js(`document.body.style.margin=0;document.body.innerHTML=${JSON.stringify(pages.fellow)}`); await zz(200);
  const thumb = "data:image/png;base64," + (await shot({ x: 90, y: 56, width: 1100, height: 619 })).toString("base64");

  const fake = `(()=>{let cb=[];window.push=(o)=>cb.forEach(f=>f(o));const thumb=${JSON.stringify(thumb)};
    window.jimmy=new Proxy({onEvent:(f)=>{cb.push(f);return()=>{cb=cb.filter(x=>x!==f)}},get:async(r)=>r==="thumb"?{data:thumb}:null,pointerOverUi(){},
      updateState:async()=>({phase:"uptodate",version:"${require("../overlay/package.json").version}",latest:"${require("../overlay/package.json").version}",checked:Date.now()-12e4})},
      {get:(o,k)=>o[k]||(()=>Promise.resolve(null))});})()`;
  const take = async (name, back, events, clip, ms = 1900) => {
    await tab(1280, 620, 1.5); await cdp("Page.addScriptToEvaluateOnNewDocument", { source: fake });
    await cdp("Page.navigate", { url: "file:///" + path.join(root, "overlay/dist/index.html").replace(/\\/g, "/") }); await zz(1100);
    await js(`{const d=document.createElement('div');d.style.cssText='position:fixed;inset:0;z-index:-1';d.innerHTML=${JSON.stringify(pages[back])};document.body.append(d)}
      push({type:"state",paused:false,paused_until:0,cards:true,timers:[]})`); await zz(1000);
    for (const e of events) { await js(`push(${JSON.stringify(e)})`); await zz(120); }
    await zz(ms); const b = await shot(clip); fs.writeFileSync(path.join(out, name + ".png"), b); console.log(name, (b.length / 1024).toFixed(0), "KB");
  };
  const answer = (mode, question, evidence, text, more = {}, awaiting = false) => [{ type: "answer_start", id: "a", question, source: "voice", mode, history: [] },
    { type: "answer_evidence", id: "a", mode, evidence, terms: [], days: [], window: "", ...more }, { type: "answer_delta", id: "a", text }, { type: "answer_end", id: "a", text, awaiting }];
  const tue = +new Date(2026, 8, 22, 11, 42), seen = { ref: "f1", kind: "screen", thumb: "x", ts: tue, day: "Tue 22 Sep", time: "11:42", app: "Chrome", title: "Northwind Fellowship", excerpt: "Send two pages and one thing you made. Applications close Friday 9 October, 18:00." };
  const heard = { ref: "s1", kind: "heard", ts: tue + 54e4, day: "Tue 22 Sep", time: "11:51", app: "Chrome", excerpt: "I really want to finish that fellowship essay this week" };
  const found = answer("recall", "what was that fellowship on Tuesday, and when does it close?", [seen, heard], "It was the Northwind Fellowship: twelve months, paid, for people who build things in public. You had the page open in Chrome on Tuesday at 11:42. Applications close on Friday 9 October at 18:00.", { terms: ["fellowship", "close", "Applications"], days: ["Tue 22 Sep"], window: "Tuesday" });
  const at = (hh, m) => new Date().setHours(hh, m, 0, 0), runs = [["Figma", 9, 5, 10, 40], ["Chrome", 10, 40, 11, 20], ["Figma", 11, 20, 12, 50], ["Discord", 12, 50, 13, 10], ["Chrome", 14, 0, 15, 5], ["Notion", 15, 5, 15, 50], ["Figma", 15, 50, 17, 30], ["Spotify", 17, 30, 17, 45], ["Chrome", 17, 45, 18, 20]].map(([app, a, b, c, d]) => ({ app, start: at(a, b), end: at(c, d) }));
  const tot = {}; runs.forEach((r) => tot[r.app] = (tot[r.app] || 0) + r.end - r.start);
  const apps = Object.entries(tot).sort((a, b) => b[1] - a[1]).map(([app, ms]) => ({ app, ms }));
  const stats = { label: "today", runs, apps, active_ms: apps.reduce((s, a) => s + a.ms, 0), first: runs[0].start, last: runs.at(-1).end, switches: 8, longest: { app: "Figma", ms: 6e6 }, match: null };
  const vitals = (i) => ({ type: "vitals", cpu: [3, 4, 2, 7, 12, 9, 4, 3, 3, 5, 18, 7, 4, 3][i], ram_mb: 1840, listen_until: 0, nav_until: 0, mic: { on: true, paused: false, call: [] },
    camera: { on: true, state: "present", why: "you're using the PC", contact: false, faces: 0, mode: "idle", holding: false, next_check_s: 240 }, capture: { paused: false, curtain: false, frames: 214 },
    brain: { model: "gemini-3.5-flash-lite", answered: "gemini-3.5-flash-lite", online: true, answered_at: Date.now() - 4e4, error: "", error_at: 0, fallbacks: 0 } });
  const half = { x: 690, y: 0, width: 590, height: 400 };

  await take("hero-answer", "plan", found);
  await take("show-me", "plan", [...found, { type: "open_evidence", index: 0 }]);
  await take("screen-now", "fellow", answer("screen", "what's on my screen?", [seen], "A page about the Northwind Fellowship: a paid year for people who build things in public. It asks for two pages and one thing you made, by Friday 9 October at 18:00."));
  await take("how-was-my-day", "plan", answer("stats", "how was my day?", [], "8h 25m on screen today. Most on Figma (4h 45m), then Chrome (2h 20m).", { window: "today", stats }));
  await take("ask-back", "fellow", answer("clarify", "what's this?", [], "Your screen right now, or something from earlier?", {}, true), half);
  await take("cards", "plan", [{ type: "card", id: 1, ts: Date.now(), kind: "FOCUS", line: "Back to: finish the fellowship essay", detail: "You've been on YouTube for 14 min since saying it." },
    { type: "card", id: 2, ts: Date.now(), kind: "DEADLINE", line: "Applications close Friday, 18:00", at: Date.now() - 2 * 864e5, detail: "Northwind Fellowship. Seen in Chrome." }], half);
  await take("status", "plan", [...Array(14).keys()].map(vitals).concat({ type: "dock", open: true }), { x: 345, y: 0, width: 590, height: 332 });
  return done();
})().catch((e) => { console.error(e); code = 1; done(); });
