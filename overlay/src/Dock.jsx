import { useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import {
  Activity, Camera, CameraOff, Check, Download, FileText, LoaderCircle, PhoneCall, Pin, ScanEye, ScanFace, Settings, TriangleAlert, Wrench, X,
} from "lucide-react";

// D66: what Jimmy is doing right now, at a glance. Python sends "vitals" every 2 s (its own CPU
// and RAM, the listening windows, mic, camera, capture, brain); Electron adds the overlay's own
// load and the update's progress ("update"). Only these components re-render on them.
// Redesigned into a compact 336 px 5-row popover with 4.5 s leave auto-close and Pin.
const bridge = window.jimmy;
const left = (until) => Math.max(0, Math.round((until - Date.now()) / 1000));
const ask = (q) => bridge?.api("ask", { q });
const busyCpu = 30;                       // % of the whole PC: above it, the pill warns
const ms = (t) => (!t ? 0 : t < 1e12 ? t * 1000 : t);   // Python may send seconds; the page uses ms
const RECENT_MS = 10 * 60_000;            // an error older than this, with no answer since, still counts
const AUTO_CLOSE_MS = 4500;

export function ago(t) {
  const s = Math.max(0, Math.round((Date.now() - ms(t)) / 1000));
  return s < 45 ? "just now" : s < 3600 ? `${Math.round(s / 60)}m ago` : `${Math.round(s / 3600)}h ago`;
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
    <svg width={size} height={size} className="-rotate-90 shrink-0" aria-hidden>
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
  if (data.length < 2) return <div className="h-[18px] w-[68px] shrink-0" />;
  const max = Math.max(10, ...data);
  const pts = data.map((d, i) => `${(i / (data.length - 1)) * 68},${16 - (d / max) * 14}`);
  return (
    <svg viewBox="0 0 68 18" className="h-[18px] w-[68px] shrink-0" aria-hidden>
      <defs>
        <linearGradient id="spark" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#38bdf8" stopOpacity="0.28" /><stop offset="1" stopColor="#38bdf8" stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon points={`0,18 ${pts.join(" ")} 68,18`} fill="url(#spark)" />
      <polyline points={pts.join(" ")} fill="none" stroke="#38bdf8" strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  );
}

function Row({ dot = "bg-emerald-400", label, value, title, right }) {
  return (
    <div title={title} className="flex h-8 items-center justify-between gap-2 rounded-lg px-2 transition-colors duration-150 hover:bg-white/[0.04]">
      <div className="flex min-w-0 items-center gap-2">
        <span className={`size-1.5 shrink-0 rounded-full ${dot}`} />
        <span className="w-[56px] shrink-0 text-[12px] text-neutral-400">{label}</span>
        <span className="truncate text-[12px] text-neutral-100">{value}</span>
      </div>
      {right && <div className="flex shrink-0 items-center gap-1.5">{right}</div>}
    </div>
  );
}

const CAMERA = {
  present: "Sees you", away: "Away", watched: "Multiple", stranger: "Other face",
  starting: "Starting…", off: "Off",
};
const inS = (s) => (s < 60 ? `${s}s` : `${Math.ceil(s / 60)}m`);
const shortModel = (m) => String(m || "").split("/").pop();

export function Dock({ onClose, hoverProps, surface, owner, onHoverChange }) {
  const { v, u, hist } = useVitals();
  const [pinned, setPinned] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [reported, setReported] = useState(false);
  const [wantCam, setWantCam] = useState(null);

  const listening = v && left(v.listen_until) > 0;
  useSecond(listening);

  const cam = v?.camera || {};
  const { userOff, idle, fault } = camInfo(cam);
  useEffect(() => { setWantCam(null); }, [userOff]);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    if (!leaving || pinned) return undefined;
    const t = setTimeout(() => onCloseRef.current(), AUTO_CLOSE_MS);
    return () => clearTimeout(t);
  }, [leaving, pinned]);

  const mic = v?.mic || {};
  const cpu = Math.round((v?.cpu || 0) + (v?.ui_cpu || 0));
  const ram = (v?.ram_mb || 0) + (v?.ui_ram_mb || 0);
  const ramLabel = ram >= 1000 ? `${(ram / 1000).toFixed(1)} GB` : `${ram} MB`;
  const ph = u?.phase || "idle";
  const bad = problems(v, u);

  const camOn = wantCam ?? !userOff;
  const toggleCam = () => { setWantCam(!camOn); bridge?.api("settings", { changes: { webcam: !camOn } }).catch(() => setWantCam(null)); };
  const resting = camOn && idle && cam.on && cam.holding === false;
  const camVal = !camOn ? "Off" : cam.released ? "Given away" : !cam.on ? "Not in use"
    : resting ? (cam.state === "away" ? "Away" : "Idle")
    : cam.contact ? "Looking" : CAMERA[cam.state] || "Starting…";
  const next = Number.isFinite(cam.next_check_s) && cam.next_check_s >= 0 ? `looks again in ${inS(cam.next_check_s)}` : null;
  const camTitle = !camOn ? "Switched off by you. Nothing is watching."
    : [cam.mode ? (idle ? "Only when you're away" : "Always on") : null,
       resting ? (next || cam.why) : cam.why || (cam.faces > 1 ? `${cam.faces} faces` : null)].filter(Boolean).join(" · ");

  const b = v?.brain || {};
  const model = shortModel(typeof b.answered === "string" && b.answered ? b.answered : b.model);
  const failing = b.error && ms(b.error_at) >= ms(b.answered_at) && Date.now() - ms(b.error_at) < RECENT_MS;
  const brainVal = b.online === false ? "Offline"
    : failing ? "Error · backup"
    : [model || "Online", b.answered_at ? ago(b.answered_at) : null].filter(Boolean).join(" · ");

  const canCheckUpdate = !["dev", "off", "downloading", "installing", "checking"].includes(ph);
  const handleReport = () => {
    setReported(true);
    ask("make a diagnostic report");
    setTimeout(() => setReported(false), 2400);
  };

  return (
    <motion.div
      onMouseEnter={(e) => {
        hoverProps?.onMouseEnter?.(e);
        onHoverChange?.(true);
        setLeaving(false);
      }}
      onMouseLeave={(e) => {
        hoverProps?.onMouseLeave?.(e);
        onHoverChange?.(false);
        if (!pinned) setLeaving(true);
      }}
      initial={{ opacity: 0, y: -6, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -6, scale: 0.98 }}
      transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
      className={`pointer-events-auto w-[336px] max-w-[calc(100vw-24px)] overflow-hidden rounded-[18px] ${surface}`}
    >
      {/* 4.5 s leave auto-close hairline */}
      <div className="h-[2px] w-full overflow-hidden bg-white/[0.04]">
        <motion.div
          key={leaving && !pinned ? "run" : "hold"}
          initial={{ scaleX: 1 }}
          animate={{ scaleX: leaving && !pinned ? 0 : 1 }}
          transition={{ duration: leaving && !pinned ? AUTO_CLOSE_MS / 1000 : 0.15, ease: "linear" }}
          className="h-full w-full origin-left bg-sky-400/80"
        />
      </div>

      {/* Minimal Header: Health dot + All good · vX.Y.Z | Pin · Close */}
      <div className="flex h-9 items-center gap-2 border-b border-white/[0.06] px-3">
        <div className="flex min-w-0 items-center gap-1.5 text-[12px]">
          <span className={`size-2 shrink-0 rounded-full ${bad.length ? "bg-amber-400" : "bg-emerald-400"}`} />
          <span className="whitespace-nowrap font-semibold text-neutral-100">
            {bad.length ? `${bad.length} ${bad.length === 1 ? "issue" : "issues"}` : "All good"}
          </span>
          <span className="text-neutral-600">·</span>
          <button
            type="button"
            disabled={!canCheckUpdate}
            onClick={() => bridge?.updateCheck?.()}
            title={canCheckUpdate ? "Click to check for updates" : ph === "dev" ? "Development copy" : `Updates: ${ph}`}
            className={`whitespace-nowrap tabular-nums text-neutral-400 ${canCheckUpdate ? "cursor-pointer hover:text-neutral-200" : "cursor-default"}`}
          >
            v{u?.version || "?"}
          </button>
          {ph === "downloading" && (
            <span className="whitespace-nowrap rounded-full bg-sky-400/18 px-1.5 py-0.5 text-[11px] font-medium tabular-nums leading-none text-sky-300">
              ↑ {Math.round((u.progress || 0) * 100)}%
            </span>
          )}
          {ph === "checking" && (
            <span className="whitespace-nowrap text-[11px] text-sky-300">Checking…</span>
          )}
          {ph === "ready" && (
            <button type="button" onClick={() => bridge?.updateNow?.()}
              className="whitespace-nowrap rounded-full bg-emerald-400/20 px-1.5 py-0.5 text-[11px] font-medium leading-none text-emerald-200 hover:bg-emerald-400/30">
              Update
            </button>
          )}
        </div>
        <span className="ml-auto flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            onClick={() => { setPinned((p) => !p); setLeaving(false); }}
            aria-label={pinned ? "Unpin status" : "Pin status open"}
            title={pinned ? "Pinned open (click to allow auto-close)" : "Pin open (disables 4.5s auto-close)"}
            className={`flex size-6 items-center justify-center rounded-full transition-colors ${pinned ? "bg-sky-400/20 text-sky-300" : "text-neutral-400 hover:bg-white/10 hover:text-neutral-100"}`}
          >
            <Pin size={12} />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex size-6 items-center justify-center rounded-full text-neutral-400 transition-colors hover:bg-white/10 hover:text-neutral-100"
          >
            <X size={13} />
          </button>
        </span>
      </div>

      {/* Conditional alert strip */}
      {bad.length > 0 && (
        <ul className="mx-2 mt-1.5 space-y-0.5 rounded-xl bg-amber-400/[0.08] px-2.5 py-1.5 text-[11.5px] leading-snug text-amber-100/90">
          {bad.map((p) => (
            <li key={p} className="flex gap-1.5">
              <span className="text-amber-300">•</span>
              <span className="line-clamp-2">{p}</span>
            </li>
          ))}
        </ul>
      )}

      {/* Unified 5-row Body */}
      {!v ? (
        <div className="flex items-center gap-2 px-3 py-5 text-[12px] text-neutral-500">
          <LoaderCircle size={13} className="animate-spin" /> Waiting for first reading…
        </div>
      ) : (
        <div className="space-y-0.5 px-2 py-1.5">
          <Row
            dot={listening ? "bg-sky-400" : mic.on && !mic.paused ? "bg-emerald-400" : "bg-amber-400"}
            label="Listening"
            value={mic.paused ? "Paused" : mic.starting ? "Starting…" : !mic.on ? "Mic off" : mic.call?.length ? "On a call" : listening ? `Just talk · ${left(v.listen_until)}s` : "Say “Jimmy”"}
            title={mic.call?.length ? `${mic.call.join(", ")} has the mic: say “Jimmy” first` : listening ? "No name needed until the ring runs out" : undefined}
            right={
              <>
                {listening && <Ring until={v.listen_until} size={14} />}
                {mic.call?.length > 0 && (
                  <button type="button" onClick={() => ask("I'm not on a call")} className="btn px-2 py-[2px] text-[11px]">Not a call</button>
                )}
                <button type="button" onClick={() => bridge?.api(mic.paused ? "resume" : "pause", { minutes: 120 })} className="btn px-2.5 py-[2px] text-[11px]">
                  {mic.paused ? "Resume" : "Pause"}
                </button>
              </>
            }
          />
          <Row
            dot={!camOn ? "bg-neutral-500" : fault ? "bg-amber-400" : "bg-emerald-400"}
            label="Camera"
            value={camVal}
            title={camTitle || undefined}
            right={
              <>
                {camOn && cam.on && !idle && cam.released && (
                  <button type="button" onClick={() => ask("take the camera back")} className="btn btn-primary px-2 py-[2px] text-[11px]">Take back</button>
                )}
                {camOn && fault && (
                  <button type="button" onClick={() => ask("fix the camera")} className="btn btn-primary px-2 py-[2px] text-[11px]"><Wrench size={10} /> Fix</button>
                )}
                <input type="checkbox" role="switch" className="switch h-[16px] w-[28px]" checked={camOn} onChange={toggleCam}
                  aria-label="Use the camera" title={camOn ? "Stop using the camera" : "Use the camera"} />
              </>
            }
          />
          <Row
            dot={v.capture?.curtain ? "bg-neutral-500" : v.capture?.paused ? "bg-amber-400" : "bg-emerald-400"}
            label="Capture"
            value={v.capture?.curtain ? "Curtain down" : v.capture?.paused ? "Paused" : `Remembering · ${v.capture?.frames || 0}`}
            right={
              <button type="button" onClick={() => bridge?.api("curtain", { on: !v.capture?.curtain })} className="btn px-2.5 py-[2px] text-[11px]">
                {v.capture?.curtain ? "Lift" : "Curtain"}
              </button>
            }
          />
          <Row
            dot={b.online === false || failing ? "bg-amber-400" : "bg-violet-400"}
            label="Brain"
            value={brainVal}
            title={b.error ? `Last error${b.error_at ? ` ${ago(b.error_at)}` : ""}: ${b.error}` : undefined}
          />
          <Row
            dot={cpu >= busyCpu ? "bg-amber-400" : "bg-sky-400"}
            label="Load"
            value={<span className="tabular-nums">{cpu}% · {ramLabel}</span>}
            title={`voice + memory ${v.ram_mb} MB · screen ${v.ui_ram_mb || 0} MB`}
            right={<Spark data={hist} />}
          />
        </div>
      )}

      {/* Clean Bottom Action Bar: Prominent Send report | Face + Settings (NO Quit here) */}
      <div className="flex h-10 items-center justify-between gap-2 border-t border-white/[0.06] bg-white/[0.03] px-2.5">
        <button
          type="button"
          onClick={handleReport}
          className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-sky-400/30 bg-sky-500/20 px-3 py-1 text-[12px] font-medium text-sky-200 transition-colors hover:bg-sky-500/30 hover:text-white active:scale-[0.97]"
        >
          {reported ? <Check size={12} className="text-emerald-300" /> : <FileText size={12} />}
          {reported ? "Report sent" : "Send report"}
        </button>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => ask(owner ? "forget my face" : "remember my face")}
            title={owner ? "Forget my face" : "Remember my face, so the curtain knows you"}
            className={`btn px-2.5 py-1 text-[12px] ${owner ? "bg-sky-400/18 text-sky-200 hover:bg-sky-400/28" : ""}`}
          >
            <ScanFace size={12} /> {owner ? "Face ✓" : "Face"}
          </button>
          <button
            type="button"
            onClick={() => { bridge?.openTimeline("settings"); onClose(); }}
            aria-label="Settings"
            title="Settings"
            className="flex size-6 shrink-0 items-center justify-center rounded-full bg-white/[0.06] text-neutral-300 transition-colors hover:bg-white/[0.13] hover:text-white"
          >
            <Settings size={13} />
          </button>
        </div>
      </div>
    </motion.div>
  );
}
