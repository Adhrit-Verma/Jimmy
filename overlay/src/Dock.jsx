import { useEffect, useState } from "react";
import { motion } from "motion/react";
import {
  Activity, Brain, Camera, CameraOff, Check, CloudOff, Cpu, Download, Eye, FileText, Gauge, LoaderCircle, MemoryStick, Mic, MicOff,
  Pause, PhoneCall, Play, RefreshCw, ScanEye, TriangleAlert, Wrench, X,
} from "lucide-react";

// D66: what Jimmy is doing right now, at a glance. Python sends "vitals" every 2 s (its own CPU
// and RAM, the listening windows, mic, camera, capture, brain); Electron adds the overlay's own
// load and the update's progress ("update"). Only these components re-render on them.
// 1.0.7: one store for the page, so the dock opens with the latest reading and the load history
// (it used to wait 2 s and start an empty chart); and "is it glitching?" answered at the top.
const bridge = window.jimmy;
const left = (until) => Math.max(0, Math.round((until - Date.now()) / 1000));
const ask = (q) => bridge?.api("ask", { q });
const busyCpu = 30;                       // % of the whole PC: above it, the pill warns
const ms = (t) => (!t ? 0 : t < 1e12 ? t * 1000 : t);   // Python may send seconds; the page uses ms
const RECENT_MS = 10 * 60_000;            // an error older than this, with no answer since, still counts

export function ago(t) {
  const s = Math.max(0, Math.round((Date.now() - ms(t)) / 1000));
  return s < 45 ? "just now" : s < 3600 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`;
}

// A pointer spotlight for any `.spot` element (index.css): two CSS variables, set on move.
export function spot(e) {
  const r = e.currentTarget.getBoundingClientRect();
  e.currentTarget.style.setProperty("--mx", `${e.clientX - r.left}px`);
  e.currentTarget.style.setProperty("--my", `${e.clientY - r.top}px`);
}

const store = { v: null, u: null, hist: [], subs: new Set(), wired: false };
const ping = () => store.subs.forEach((f) => f((n) => n + 1));
function wire() {
  if (store.wired || !bridge) return;
  store.wired = true;
  bridge.updateState?.().then((u) => { if (u) { store.u = u; ping(); } }).catch(() => {});
  bridge.onEvent((ev) => {
    if (ev.type === "vitals") {
      store.hist = [...store.hist, (ev.cpu || 0) + (ev.ui_cpu || 0)].slice(-30);   // the last minute
      store.v = ev;
      ping();
    }
    if (ev.type === "update") { store.u = ev; ping(); }
  });
}
export function useVitals() {
  const [, tick] = useState(0);
  useEffect(() => {
    wire();
    store.subs.add(tick);
    return () => { store.subs.delete(tick); };
  }, []);
  return { v: store.v, u: store.u, hist: store.hist };
}

// The camera, read from vitals (contract: {on, state, why, released, contact, faces, mode, holding, next_check_s}).
function camInfo(cam = {}) {
  const userOff = /switched off by you/i.test(cam.why || "");
  const idle = cam.mode === "idle";               // no mode (an older Python): the always-on camera
  const calm = userOff || /using the pc|you're away|resting/i.test(cam.why || "");   // not faults
  const fault = !userOff && (!cam.on || (!!cam.why && !cam.released && !calm));
  return { userOff, idle, fault };
}

// What looks wrong right now, in words: the dock's header and the pill's warning sign.
export function problems(v, u) {
  if (!v) return [];
  const out = [];
  const b = v.brain || {};
  if (b.error && Date.now() - ms(b.error_at) < RECENT_MS && ms(b.error_at) >= ms(b.answered_at)) {
    out.push(`The AI failed ${ago(b.error_at)}: ${b.error}`);
  }
  const cam = v.camera || {};
  if (camInfo(cam).fault) out.push(`Camera: ${cam.why || "not working"}`);
  const mic = v.mic || {};
  if (!mic.on && !mic.paused && !mic.starting) out.push("The microphone isn't on");
  if (u?.phase === "error") out.push(`Updates: ${u.error || "couldn't check"}`);
  return out;
}

// A 1 s clock, only while something counts down.
function useSecond(active) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!active) return undefined;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [active]);
}

// The listening window as a ring: full when it opens, empty when Jimmy needs its name again.
const totals = new Map();
function Ring({ until, size = 14 }) {
  if (!totals.has(until)) { totals.clear(); totals.set(until, Math.max(1, left(until))); }
  const frac = left(until) / totals.get(until);
  const r = size / 2 - 1.5, c = 2 * Math.PI * r;
  return (
    <svg width={size} height={size} className="-rotate-90" aria-hidden>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(255,255,255,0.12)" strokeWidth="2" />
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#38bdf8" strokeWidth="2" strokeLinecap="round"
        strokeDasharray={c} strokeDashoffset={c * (1 - frac)} style={{ transition: "stroke-dashoffset 1s linear" }} />
    </svg>
  );
}

// Small signals beside the pill's dot: the listening window, the camera, an update, a busy Jimmy, a problem.
export function Signals({ compact }) {
  const { v, u } = useVitals();
  const listening = v && left(v.listen_until) > 0;
  useSecond(listening);
  if (!v && !u) return null;
  const cam = v?.camera;
  const cpu = (v?.cpu || 0) + (v?.ui_cpu || 0);
  const upd = u && ["downloading", "ready", "installing"].includes(u.phase);
  const bad = problems(v, u);
  const { userOff } = camInfo(cam);
  return (
    <span className="flex items-center gap-1.5">
      {bad.length > 0 && (
        // 1.0.7: something is wrong: say so on the pill, even when it's only a dot. The dock says what.
        <span className="flex" role="img" aria-label={bad.join(". ")} title={`${bad.join("\n")}\nHover the pill, then Status`}>
          <TriangleAlert size={12} className="text-amber-300" />
        </span>
      )}
      {listening && (
        <span className="flex items-center gap-1" title="No need to say “Jimmy” until the ring runs out">
          <Ring until={v.listen_until} />
          {!compact && <span className="tabular-nums text-[11px] text-sky-300">{left(v.listen_until)}s</span>}
        </span>
      )}
      {!compact && userOff && <CameraOff size={12} className="text-neutral-500" aria-label="Camera off (you switched it off)" />}
      {!compact && cam?.on && cam.holding !== false && (
        cam.contact ? <ScanEye size={12} className="text-sky-300" aria-label="Looking at you" />
          : <Camera size={12} className={cam.state === "present" ? "text-emerald-300/80" : "text-neutral-500"}
              aria-label={`Camera: ${cam.state || "starting"}`} />
      )}
      {!compact && v?.mic?.call?.length > 0 && <PhoneCall size={12} className="text-amber-300" aria-label="On a call" />}
      {upd && (
        <span className="relative flex" title={u.phase === "downloading" ? `Downloading Jimmy ${u.latest}` : `Jimmy ${u.latest} is ready`}>
          <Download size={12} className={u.phase === "ready" ? "text-emerald-300" : "text-sky-300"} />
          <span className="absolute -right-0.5 -top-0.5 size-1.5 animate-ping rounded-full bg-sky-400" />
        </span>
      )}
      {!compact && cpu >= busyCpu && <Activity size={12} className="text-amber-300" aria-label={`Jimmy is busy: ${Math.round(cpu)}% CPU`} />}
    </span>
  );
}

function Spark({ data }) {
  if (data.length < 2) return <div className="h-8" />;
  const max = Math.max(10, ...data);
  const pts = data.map((d, i) => `${(i / (data.length - 1)) * 100},${30 - (d / max) * 27}`);
  return (
    <svg viewBox="0 0 100 30" preserveAspectRatio="none" className="h-8 w-full">
      <defs>
        <linearGradient id="spark" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#38bdf8" stopOpacity="0.28" /><stop offset="1" stopColor="#38bdf8" stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon points={`0,30 ${pts.join(" ")} 100,30`} fill="url(#spark)" />
      <polyline points={pts.join(" ")} fill="none" stroke="#38bdf8" strokeWidth="1.5" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  );
}

const TONES = { sky: "#38bdf8", ok: "#34d399", warn: "#fbbf24", off: "#a3a3a3", violet: "#a78bfa" };

function Tile({ icon: Icon, title, tone = "off", value, sub, right, children }) {
  const c = TONES[tone] || tone;
  return (
    <div onMouseMove={spot} className="spot tone flex min-h-[118px] flex-col rounded-2xl p-3.5">
      <div className="flex items-center gap-2">
        <span className="disc size-6" style={{ background: `${c}1f`, color: c }}><Icon size={12} /></span>
        <span className="label">{title}</span>
        <span className="ml-auto">{right}</span>
      </div>
      <div className="mt-2.5 text-[14px] font-semibold leading-snug text-neutral-50">{value}</div>
      {sub && <div className="mt-0.5 text-[11.5px] leading-snug text-neutral-400">{sub}</div>}
      {children && <div className="mt-auto flex flex-wrap items-center gap-1.5 pt-2.5">{children}</div>}
    </div>
  );
}

function Btn({ onClick, children, disabled, strong }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} className={`btn ${strong ? "btn-primary" : ""}`}>
      {children}
    </button>
  );
}

const CAMERA = {
  present: "Sees you", away: "No one there", watched: "More than one face", stranger: "Someone else",
  starting: "Starting…", off: "Off",
};
const UPDATE = {
  idle: "Not checked yet", checking: "Checking…", uptodate: "Up to date", downloading: "Downloading",
  ready: "Ready to install", installing: "Installing…", error: "Couldn't check", off: "Updates switched off",
  dev: "Development copy",
};
const inS = (s) => (s < 60 ? `${s}s` : `${Math.ceil(s / 60)} min`);
const shortModel = (m) => String(m || "").split("/").pop();

function CameraTile({ cam }) {
  const { userOff, idle, fault } = camInfo(cam);
  const [want, setWant] = useState(null);           // the switch moves at once; vitals confirm it
  useEffect(() => { setWant(null); }, [userOff]);
  const on = want ?? !userOff;
  const toggle = () => { setWant(!on); bridge?.api("settings", { changes: { webcam: !on } }).catch(() => setWant(null)); };
  const resting = on && idle && cam.on && cam.holding === false;
  const value = !on ? "Off" : cam.released ? "Given away" : !cam.on ? "Not in use"
    : resting ? (cam.state === "away" ? "You're away" : "Off while you work")
    : cam.contact ? "Looking at you" : CAMERA[cam.state] || "Starting…";
  const next = Number.isFinite(cam.next_check_s) && cam.next_check_s >= 0 ? `looks again in ${inS(cam.next_check_s)}` : null;
  const sub = !on ? "Switched off by you. Nothing is watching."
    : [cam.mode ? (idle ? "Only when you're away" : "Always on") : null,
       resting ? (next || cam.why) : cam.why || (cam.faces > 1 ? `${cam.faces} faces` : null)].filter(Boolean).join(" · ");
  return (
    <Tile icon={!on ? CameraOff : cam.contact ? Eye : Camera} title="Camera"
      tone={!on ? "off" : fault ? "warn" : cam.on && cam.state === "present" ? "ok" : "off"}
      value={value} sub={sub || null}
      right={<input type="checkbox" role="switch" className="switch" checked={on} onChange={toggle}
        aria-label="Use the camera" title={on ? "Stop using the camera" : "Use the camera"} />}>
      {on && cam.on && !idle && (cam.released
        ? <Btn strong onClick={() => ask("take the camera back")}>Take it back</Btn>
        : <Btn onClick={() => ask("let go of the camera")}>Let go 30 min</Btn>)}
      {on && <Btn onClick={() => ask("what's wrong with the camera")}>Why?</Btn>}
      {on && fault && <Btn strong onClick={() => ask("fix the camera")}><Wrench size={11} /> Fix it</Btn>}
    </Tile>
  );
}

function BrainTile({ b = {} }) {
  const n = Array.isArray(b.fallbacks) ? b.fallbacks.length : Number(b.fallbacks) || 0;
  const model = shortModel(typeof b.answered === "string" && b.answered ? b.answered : b.model);
  const failing = b.error && ms(b.error_at) >= ms(b.answered_at) && Date.now() - ms(b.error_at) < RECENT_MS;
  return (
    <Tile icon={b.online === false ? CloudOff : Brain} title="Brain"
      tone={b.online === false ? "warn" : failing ? "warn" : "violet"}
      value={b.online === false ? "Offline" : model || "Online"}
      sub={b.online === false ? "No key: answers show what I found"
        : [b.answered_at ? `answered ${ago(b.answered_at)}` : "answers and actions",
           n ? `backup used ${n}×` : null].filter(Boolean).join(" · ")}>
      {b.error && (
        <div className={`w-full rounded-lg px-2 py-1.5 text-[11px] leading-snug ${failing ? "bg-amber-400/10 text-amber-200" : "wash text-neutral-400"}`}>
          <span className="line-clamp-2" title={b.error}>Last error{b.error_at ? ` ${ago(b.error_at)}` : ""}: {b.error}</span>
        </div>
      )}
      {!b.error && <Btn onClick={() => bridge?.openTimeline("settings")}>Settings</Btn>}
    </Tile>
  );
}

export function Dock({ onClose, hoverProps, surface }) {
  const { v, u, hist } = useVitals();
  const listening = v && left(v.listen_until) > 0;
  const nav = v && left(v.nav_until) > 0;
  useSecond(listening || nav);
  const mic = v?.mic || {};
  const cpu = Math.round((v?.cpu || 0) + (v?.ui_cpu || 0));
  const ram = (v?.ram_mb || 0) + (v?.ui_ram_mb || 0);
  const ph = u?.phase || "idle";
  const bad = problems(v, u);
  return (
    <motion.div {...hoverProps}
      initial={{ opacity: 0, y: -6, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -6 }}
      transition={{ duration: 0.2, ease: [0.165, 0.84, 0.44, 1] }}
      className={`pointer-events-auto w-[560px] rounded-[22px] p-3 ${surface}`}>
      <div className="mb-2.5 flex items-center gap-2 px-1">
        <span className="flex items-center gap-2 text-[13px] font-semibold text-neutral-100">
          <span className="disc size-6 bg-sky-400/15 text-sky-300"><Gauge size={13} /></span> Jimmy, right now
        </span>
        {v && (bad.length ? (
          <span className="flex items-center gap-1 rounded-full bg-amber-400/12 px-2 py-0.5 text-[11px] text-amber-200">
            <TriangleAlert size={11} /> {bad.length === 1 ? "1 thing to look at" : `${bad.length} things to look at`}
          </span>
        ) : (
          <span className="flex items-center gap-1 rounded-full bg-emerald-400/10 px-2 py-0.5 text-[11px] text-emerald-200">
            <Check size={11} /> All working
          </span>
        ))}
        <span className="ml-auto flex items-center gap-1">
          <Btn onClick={() => ask("make a diagnostic report")}><FileText size={11} /> Report</Btn>
          <button type="button" onClick={onClose} className="btn btn-ghost p-1.5" aria-label="Close"><X size={13} /></button>
        </span>
      </div>
      {bad.length > 0 && (
        <ul className="mb-2 space-y-0.5 rounded-2xl bg-amber-400/[0.07] px-3 py-2 text-[11.5px] leading-snug text-amber-100/90">
          {bad.map((p) => <li key={p} className="flex gap-1.5"><span className="text-amber-300">•</span><span className="line-clamp-2">{p}</span></li>)}
        </ul>
      )}
      {!v ? (
        <div className="flex items-center gap-2 px-1 py-6 text-[12px] text-neutral-500">
          <LoaderCircle size={14} className="animate-spin" /> Waiting for Jimmy's first reading…
        </div>
      ) : (
        <div className="grid grid-cols-3 gap-2">
          <Tile icon={mic.on && !mic.paused ? Mic : MicOff} title="Listening" tone={listening ? "sky" : mic.on && !mic.paused ? "ok" : "warn"}
            value={mic.paused ? "Paused" : mic.starting ? "Voice starting…" : !mic.on ? "Mic off" : mic.call?.length ? "On a call" : listening ? `Just talk · ${left(v.listen_until)}s` : "Say “Jimmy, …”"}
            right={listening ? <Ring until={v.listen_until} size={16} /> : null}
            sub={mic.call?.length ? `${mic.call.join(", ")} has the mic: say “Jimmy” first`
              : nav ? `“next”, “scroll down” work for ${left(v.nav_until)}s` : listening ? "No name needed until the ring runs out" : null}>
            {mic.call?.length > 0 && <Btn onClick={() => ask("I'm not on a call")}>Not a call</Btn>}
            <Btn onClick={() => bridge?.api(mic.paused ? "resume" : "pause", { minutes: 120 })}>
              {mic.paused ? <><Play size={11} /> Resume</> : <><Pause size={11} /> Pause 2h</>}
            </Btn>
          </Tile>
          <CameraTile cam={v.camera || {}} />
          <BrainTile b={v.brain} />
          <Tile icon={Cpu} title="Jimmy's load" tone={cpu >= busyCpu ? "warn" : "sky"}
            value={<span className="tabular-nums">{cpu}% CPU · {ram >= 1000 ? `${(ram / 1000).toFixed(1)} GB` : `${ram} MB`}</span>}
            sub={<span className="flex items-center gap-1 tabular-nums"><MemoryStick size={11} /> voice + memory {v.ram_mb} MB · screen {v.ui_ram_mb || 0} MB</span>}>
            <div className="w-full"><Spark data={hist} /></div>
          </Tile>
          <Tile icon={Download} title="Update" tone={ph === "ready" ? "ok" : ph === "error" ? "warn" : ph === "downloading" ? "sky" : "off"}
            value={ph === "downloading" ? `Jimmy ${u.latest} · ${Math.round((u.progress || 0) * 100)}%${u.size ? ` of ${u.size >= 1e7 ? Math.round(u.size / 1e6) : (u.size / 1e6).toFixed(1)} MB` : ""}`
              : ph === "ready" || ph === "installing" ? `Jimmy ${u.latest}: ${UPDATE[ph].toLowerCase()}` : UPDATE[ph] || ph}
            sub={<>You have {u?.version || "?"}{u?.checked ? ` · checked ${new Date(u.checked).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : ""}{u?.error ? ` · ${u.error}` : ""}</>}>
            {ph === "downloading" && (
              <div className="h-1 w-full overflow-hidden rounded-full bg-white/10">
                <div className="h-full origin-left rounded-full bg-sky-400 transition-transform duration-500"
                  style={{ transform: `scaleX(${u.progress || 0})` }} />
              </div>
            )}
            {ph === "ready" && <Btn strong onClick={() => bridge?.updateNow?.()}><Check size={11} /> Update now</Btn>}
            {!["dev", "off", "downloading", "installing", "checking"].includes(ph) && (
              <Btn onClick={() => bridge?.updateCheck?.()}><RefreshCw size={11} /> Check now</Btn>
            )}
          </Tile>
          <Tile icon={v.capture?.curtain ? CameraOff : Activity} title="Capture"
            tone={v.capture?.paused ? "warn" : v.capture?.curtain ? "off" : "ok"}
            value={v.capture?.curtain ? "Curtain down" : v.capture?.paused ? "Paused" : "Remembering"}
            sub={`${v.capture?.frames || 0} screens kept since start`}>
            <Btn onClick={() => bridge?.api("curtain", { on: !v.capture?.curtain })}>
              {v.capture?.curtain ? "Lift curtain" : "Curtain"}
            </Btn>
          </Tile>
        </div>
      )}
    </motion.div>
  );
}
