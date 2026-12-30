// Hovering and pressing the pill, every frame, on the built page in headless Edge (D89, D90):
//   cd overlay && npx vite build && node ../tests/hover.cjs          (both parts at once, ~25 s)
// In a browser of its own because in the real overlay your own mouse interferes. Not in CI.
const { spawn } = require("child_process"), http = require("http"), path = require("path"), fs = require("fs");
const part = process.argv[2], shots = process.argv[3];
if (!part) {
  const runs = ["a", "b"].map((x) => new Promise((r) => { let o = ""; const c = spawn(process.execPath, [__filename, x]); c.stdout.on("data", (d) => o += d); c.stderr.on("data", (d) => o += d); c.on("close", (code) => { console.log(o.trim()); r(code); }); }));
  Promise.all(runs).then((c) => process.exit(c.some(Boolean) ? 1 : 0)); return;
}
const port = part === "a" ? 9391 : 9392, page = "file:///" + path.resolve(__dirname, "../overlay/dist/index.html").replace(/\\/g, "/");
setTimeout(() => { console.log("BAD  took over 50 s"); p.kill(); process.exit(1); }, 50_000).unref();
const p = spawn("C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", ["--headless=new", `--remote-debugging-port=${port}`, "--allow-file-access-from-files", "--window-size=1536,900", "--user-data-dir=" + path.join(process.env.TEMP, "ud-hover" + port), "about:blank"], { stdio: "ignore" });
const get = (u) => new Promise((r, j) => http.get(u, (s) => { let b = ""; s.on("data", (d) => b += d); s.on("end", () => r(JSON.parse(b))); }).on("error", j));
const zz = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0; const say = (ok, what, more = "") => { if (!ok) bad++; console.log(ok ? "ok  " : "BAD ", what, more); };
(async () => {
  let t; for (let i = 0; i < 40 && !t; i++) { await zz(250); try { t = (await get(`http://127.0.0.1:${port}/json`)).find((x) => x.type === "page"); } catch {} }
  const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r) => ws.onopen = r);
  let id = 0; const wait = {}, errs = [];
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.method === "Runtime.exceptionThrown") errs.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text); if (d.method === "Log.entryAdded" && d.params.entry.level !== "info") errs.push(d.params.entry.text); wait[d.id]?.(d.result); };
  const cdp = (method, params = {}) => new Promise((r) => { wait[++id] = r; ws.send(JSON.stringify({ id, method, params })); });
  const js = async (e) => (await cdp("Runtime.evaluate", { expression: e, returnByValue: true, awaitPromise: true })).result?.value;
  let X = 0, Y = 0; const move = (x, y) => (X = x, Y = y, cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }));
  const click = async (n = 1) => { for (let c = 1; c <= n; c++) for (const type of ["mousePressed", "mouseReleased"]) await cdp("Input.dispatchMouseEvent", { type, x: X, y: Y, button: "left", clickCount: c }); };
  await cdp("Page.enable"); await cdp("Runtime.enable"); await cdp("Log.enable");
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: `(()=>{let cb=[];let s={paused:false,paused_until:0,cards:true,timers:[],focus:null};
    window.push=(o)=>cb.forEach(f=>f(o));window.st=(o)=>{s={...s,...o};push({type:"state",...s})};window.calls=[];window.rects=[];window.addEventListener("error",e=>{window.roe=(window.roe||0)+/ResizeObserver/.test(e.message)});
    window.jimmy=new Proxy({onEvent:(f)=>{cb.push(f);setTimeout(()=>st({}),50);return()=>{cb=cb.filter(x=>x!==f)}},pointerOverUi:(r)=>rects.push(r),
     api:async(r,b)=>{calls.push(r+(b?.minutes??""));if(r==="pause"||r==="resume")setTimeout(()=>st({paused:r==="pause",paused_until:r==="pause"?Date.now()+(b.minutes>0?b.minutes*6e4:3650*864e5):0}),15);return{}},
     openTimeline:(v,p)=>calls.push('open:'+v+':'+(p?.news||'')),
     updateState:async()=>({phase:"uptodate",version:"2.8.0",latest:"2.8.0",checked:Date.now()})},{get:(o,k)=>o[k]||(()=>Promise.resolve(null))});
    window.rec=(ms)=>new Promise(done=>{const out=[],t0=performance.now();const f=()=>{const e=document.querySelector(".pill");if(e){const r=e.getBoundingClientRect();const dot=e.querySelector(".size-2")?.getBoundingClientRect();
      const u=document.elementFromPoint(window.mx||0,window.my||0);const b=u?.closest("button");out.push([Math.round(performance.now()-t0),+r.left.toFixed(1),+r.right.toFixed(1),+r.height.toFixed(1),dot?+(dot.left).toFixed(1):null,b?(b.getAttribute("aria-label")||b.innerText).trim().slice(0,22):u?.closest(".pill")?"pill":u?.closest(".pointer-events-auto")?"dead":"-"])}else out.push([Math.round(performance.now()-t0),null]);
      performance.now()-t0<ms?requestAnimationFrame(f):done(out)};requestAnimationFrame(f)});
    addEventListener("mousemove",e=>{window.mx=e.clientX;window.my=e.clientY},true);})()` });
  const load = async () => { await cdp("Page.navigate", { url: page }); await zz(2600); X = 5; Y = 500; await move(5, 500); await zz(500); };
  const shot = async (n) => { if (!shots) return; const s = await cdp("Page.captureScreenshot", { format: "png", clip: { x: 380, y: 0, width: 780, height: 330, scale: 1 } }); fs.writeFileSync(path.join(shots, n + ".png"), Buffer.from(s.data, "base64")); };
  const btn = (l) => js(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>((b.getAttribute('aria-label')||'')+'|'+(b.innerText||'')).includes(${JSON.stringify(l)}));if(!b)return null;const r=b.getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2,r.left,r.right]})()`);
  const pill = () => js(`(()=>{const e=document.querySelector('.pill');if(!e)return null;const r=e.getBoundingClientRect();return [r.left,r.right,r.height,e.innerText.replace(/\\s+/g,' ').trim()]})()`);
  const still = async () => { for (let k = 0, was = ''; k < 40; k++) { await zz(100); const now = String(await pill()); if (now === was && k > 5) return; was = now; } };
  const dirs = (f, i) => { let last = 0, n = 0; for (let k = 1; k < f.length; k++) { const d = f[k][i] - f[k - 1][i]; if (Math.abs(d) > 0.6) { if (last && Math.sign(d) !== last) n++; last = Math.sign(d); } } return n; };
  const moved = (f, i) => { const v = f.map((x) => x[i]).filter((x) => x != null); return Math.max(...v) - Math.min(...v); };
  let f, a;
  if (part.includes('a')) {
  await load();
  // 1 opening: grows once, both edges one way, the dot always in view
  await move(755, 14); f = await js("rec(1100)");
  say(dirs(f, 1) === 0 && dirs(f, 2) === 0, "opening: each edge goes one way", `turns ${dirs(f, 1)}/${dirs(f, 2)}`);
  say(f.every((x) => x[4] == null || (x[4] >= x[1] - 1 && x[4] <= x[2])), "opening: the dot stays inside the pill", `dot off by ${Math.max(...f.map((x) => x[1] - (x[4] ?? 1e9))).toFixed(0)} px`);
  a = await pill(); await shot("open");
  // 2 each button hovered: nothing moves, the button is the one under the pointer
  for (const l of ["Ask by", "What Jimmy", "Timeline (", "Insights (", "Map:", "Set focus", "Privacy curtain", "Pause for 2", "Quit Jimmy"]) {
    const b = await btn(l); if (!b) { say(false, `button ${l}`, "missing"); continue; }
    await move(b[0], b[1]); f = await js("rec(260)");
    say(moved(f, 1) < 0.6 && moved(f, 2) < 0.6 && f.slice(2).every((x) => x[5].includes(l.slice(0, 12)) || l.startsWith(x[5].slice(0, 8))), `hover ${l}`, `moved ${moved(f, 1).toFixed(1)}/${moved(f, 2).toFixed(1)} under ${[...new Set(f.map((x) => x[5]))]}`);
  }
  // 3 the tip's strip and the margin don't take the mouse
  { const b = await btn("Quit Jimmy"); await move(b[0], b[1]); await zz(300); const z = await js(`(()=>{let n=0;for(let x=300;x<1240;x+=4)for(let y=1;y<90;y+=3){const e=document.elementFromPoint(x,y);if(e&&e.closest('.pointer-events-auto')&&!e.closest('.pill'))n++}return n})()`); say(z === 0, "with a tip showing, nothing outside the pill takes the mouse", `${z} dead points`); }
  // 4 a sweep along the pill and back
  { const rec = js("rec(900)"); for (let x = a[0] + 10; x < a[1] - 10; x += 22) { await move(x, 22); } for (let x = a[1] - 10; x > a[0] + 10; x -= 22) { await move(x, 22); } f = await rec; say(moved(f, 1) < 0.6 && moved(f, 2) < 0.6, "sweeping along it: still", `${moved(f, 1).toFixed(1)}/${moved(f, 2).toFixed(1)}`); }
  // 5 pause / resume in place, frame by frame
  { const b = await btn("Pause for 2"); await move(b[0], b[1]); await zz(200);
    for (const [what, n] of [["press Pause", 1], ["press Resume", 1], ["double-press Pause", 2]]) { const rec = js("rec(900)"); await click(n); f = await rec; const u = [...new Set(f.map((x) => x[5]))]; say(u.every((x) => /^(Pause for 2|Resume)/.test(x)) && moved(f, 2) < 0.6, what + ": only Pause/Resume is ever under the pointer", `right edge ${moved(f, 2).toFixed(1)}, under ${u.join(" | ")}`); if (n === 1) await zz(650); }
    say(/Pause|Paused/.test((await pill())[3]), "says", (await pill())[3]); await shot("paused");
    const c = await btn("Until I resume"); await move(c[0], c[1]); await zz(700); let rec = js("rec(2600)"); await click(); f = await rec; say(moved(f, 2) < 0.6 && f.at(-1)[5].startsWith("Pause until"), "pick another length: it stays under the pointer", `${moved(f, 2).toFixed(1)} ${f.at(-1)[5]}`); }
  }
  if (part.includes('b')) { await load();
  // 6 leaving closes once; coming straight back doesn't flicker
  { await move(755, 14); await zz(900); await move(5, 500); f = await js("rec(1200)"); say(dirs(f, 1) === 0 && dirs(f, 2) === 0 && f.at(-1)[3] < 30, "leaving: closes once", `turns ${dirs(f, 1)}/${dirs(f, 2)} height ${f.at(-1)[3]}`);
    say(await js("rects.at(-1)") === null, "leaving: the mouse is given back");
    const e = await pill(); await move((e[0] + e[1]) / 2, 14); await zz(700); await move(5, 500); await zz(150); await move(760, 20); f = await js("rec(700)"); say(moved(f, 1) < 0.6 && f.at(-1)[3] > 30, "out for 150 ms and back: stays open", `${moved(f, 1).toFixed(1)}`); }
  await js("st({paused:false,paused_until:0})"); await move(5, 500); await zz(900);
  // 7 passing over it: doesn't open
  { const rec = js("rec(900)"); for (let y = 60; y > 0; y -= 8) { await move(755, y); await zz(12); } await move(755, 90); f = await rec; say(Math.max(...f.map((x) => x[3])) < 30, "passing over: doesn't open", `max height ${Math.max(...f.map((x) => x[3]))}`); }
  // 8 things that change under a still pointer: a message, a focus, a timer
  { await move(755, 14); await zz(900); for (const [l, ev] of [["a focus arrives", "st({focus:{text:'finish the report',ts:Date.now()}})"], ["a timer arrives", "st({timers:[{id:1,text:'tea, 10 min timer',due:Date.now()+422000}]})"], ["a toast", "push({type:'toast',text:'A better speech model is ready: Settings, Hearing',icon:'check'})"], ["they go", "st({focus:null,timers:[]})"]]) {
      const b = await btn("Privacy curtain"); await move(b[0], b[1]); await zz(120); const rec = js("rec(700)"); await js(ev); f = await rec; const u = [...new Set(f.map((x) => x[5]))]; say(moved(f, 2) < 0.6 && u.length === 1, `${l}: the hovered button stays`, `right ${moved(f, 2).toFixed(1)}, under ${u.join(" | ")}`); }
    await shot("busy"); }
  // 9 the dock: open, version, across the gap, close
  await load(); { await move(755, 14); await still(); const b = await btn("What Jimmy"); await move(b[0], b[1]); await click(); await js(`push({type:"vitals",cpu:3,ram_mb:443,mic:{on:true,call:[]},camera:{on:true,state:"present",why:"",mode:"idle",next_check_s:200},capture:{frames:3},brain:{model:"gemini-3.1-flash-lite",online:true},nav_until:0,listen_until:0})`); await zz(700);
    const v = await btn("2.8.0"); say(!!v, "dock shows the version"); if (v) { const rec = js("rec(900)"); for (let k = 0; k <= 20; k++) { await move(b[0] + (v[0] - b[0]) * k / 20, b[1] + (v[1] - b[1]) * k / 20); await zz(15); } f = await rec; say(moved(f, 1) < 0.6 && f.at(-1)[5].length > 1 && !f.some((x) => x[5] === "-"), "pill to the dock's version: no gap, nothing moves", `under ${[...new Set(f.map((x) => x[5]))].join(" | ")}`);
      console.log("     version control:", await js(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.innerText.includes('2.8.0'));const c=getComputedStyle(b);return b.outerHTML.slice(0,330)+' cursor:'+c.cursor+' select:'+c.userSelect})()`)); await click(); await zz(100); say((await js("calls.join()")).includes("open:timeline:auto"), "pressing the version opens What's new"); }
    await move(5, 500); await zz(1500); say(!!(await btn("2.8.0")), "leaving the dock: still there after 1.5 s"); await zz(3600); say(!(await btn("2.8.0")), "and gone after its 4.5 s"); say((await pill())[2] < 30, "the pill is closed too"); }
  }
  say(!(await js("window.roe||0")), "no ResizeObserver loops", String(await js("window.roe||0"))); say(!errs.length, "no page errors", [...new Set(errs)].slice(0, 3).join(" ; "));
  console.log(bad ? `${bad} BAD` : "all good"); ws.close(); p.kill(); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); p.kill(); process.exit(2); });
