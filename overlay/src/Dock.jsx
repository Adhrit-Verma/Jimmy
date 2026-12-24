import { useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import {
  Activity, Camera, CameraOff, Check, Download, EyeOff, FileText, LoaderCircle,
  Mic, MicOff, Monitor, PhoneCall, Pin, RefreshCw, ScanEye, ScanFace, Settings, Sparkles,
  TriangleAlert, Wrench, X,
} from "lucide-react";

// D66: what Jimmy is doing right now, at a glance. Python sends "vitals" every 2 s (its own CPU
// and RAM, the listening windows, mic, camera, capture, brain); Electron adds the overlay's own
// load and the update's progress ("update"). Only these components re-render on them.
// Compact 340 px single-surface popover: flat rows on one glass plane, restrained monochrome +
// sky accent, inline update check in the header, and conditional banner only when active.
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
    return () => { clearInterval(t); };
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
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(255,255,255,0.14)" strokeWidth="2" />
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#38bdf8" strokeWidth="2" strokeLinecap="round"
        strokeDasharray={c} strokeDashoffset={c * (1 - frac)} style={{ transition: "stroke-dashoffset 1s linear" }} />
    </svg>
  );
}

// Small signals beside the pill's dot: alert, listening window, camera, call, update, busy CPU.
// Alert, call, and update icons are clickable to jump straight into Status.
export function Signals({ compact, onOpenDock }) {
  const { v, u } = useVitals();
  const listening = v && left(v.listen_until) > 0;
  useSecond(listening);
  if (!v && !u) return null;
  const cam = v?.camera;
  const cpu = (v?.cpu || 0) + (v?.ui_cpu || 0);
  const upd = u && ["downloading", "ready", "installing"].includes(u.phase);
  const bad = problems(v, u);
  const { userOff } = camInfo(cam);
  const open = (e) => {
    if (!onOpenDock) return;
    e.stopPropagation();
    onOpenDock();
  };
  return (
    <span className="flex items-center gap-1.5">
      {bad.length > 0 && (
        <button
          type="button"
          onClick={open}
          aria-label={bad.join(". ")}
          title={`${bad.join("\n")}\nClick to open Status`}
          className="flex cursor-pointer items-center transition-transform hover:scale-110"
        >
          <TriangleAlert size={12} className="text-amber-300" />
        </button>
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
          : <Camera size={12} className={cam.state === "present" ? "text-neutral-300" : "text-neutral-500"}
              aria-label={`Camera: ${cam.state || "starting"}`} />
      )}
      {!compact && v?.mic?.call?.length > 0 && (
        <button type="button" onClick={open} title="On a call · click to open Status" className="flex cursor-pointer items-center">
          <PhoneCall size={12} className="text-amber-300" aria-label="On a call" />
        </button>
      )}
      {upd && (
        <button
          type="button"
          onClick={open}
          title={u.phase === "downloading" ? `Downloading Jimmy ${u.latest} · click for Status` : `Jimmy ${u.latest} is ready · click to update`}
          className="relative flex cursor-pointer items-center transition-transform hover:scale-110"
        >
          <Download size={12} className="text-sky-300" />
          <span className="absolute -right-0.5 -top-0.5 size-1.5 animate-ping rounded-full bg-sky-400" />
        </button>
      )}
      {!compact && cpu >= busyCpu && <Activity size={12} className="text-amber-300" aria-label={`Jimmy is busy: ${Math.round(cpu)}% CPU`} />}
    </span>
  );
}

function Spark({ data }) {
  if (data.length < 2) return <div className="h-[16px] w-[64px] shrink-0" />;
  const w = 64, h = 16;
  const max = Math.max(10, ...data);
  const coords = data.map((d, i) => [
    (i / (data.length - 1)) * (w - 2) + 1,
    h - 2 - (d / max) * (h - 4),
  ]);
  const pts = coords.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const [lx, ly] = coords[coords.length - 1];
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-[16px] w-[64px] shrink-0" aria-hidden>
      <defs>
        <linearGradient id="spark" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#38bdf8" stopOpacity="0.24" />
          <stop offset="1" stopColor="#38bdf8" stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon points={`1,${h} ${pts} ${lx.toFixed(1)},${h}`} fill="url(#spark)" />
      <polyline points={pts} fill="none" stroke="#38bdf8" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={lx} cy={ly} r="1.75" fill="#38bdf8" />
    </svg>
  );
}

function Row({ icon, label, value, title, right }) {
  return (
    <div
      title={title}
      className="flex h-[33px] items-center justify-between gap-2 rounded-lg px-2 transition-colors duration-150 hover:bg-white/[0.04]"
    >
      <div className="flex min-w-0 items-center gap-2">
        <span className="flex w-4 shrink-0 items-center justify-center">{icon}</span>
        <span className="w-[58px] shrink-0 text-[12px] text-neutral-400">{label}</span>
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

export function Dock({ onClose, surface, owner, pointerInside = true }) {
  const { v, u, hist } = useVitals();
  const [pinned, setPinned] = useState(false);
  const [reported, setReported] = useState(false);
  const [wantCam, setWantCam] = useState(null);
  const [forgetArm, setForgetArm] = useState(false);

  const listening = v && left(v.listen_until) > 0;
  const ph = u?.phase || "idle";
  const justChecked = ph === "uptodate" && !!u?.checked && Date.now() - ms(u.checked) < 12_000;
  useSecond(listening || justChecked);

  const cam = v?.camera || {};
  const { userOff, idle, fault } = camInfo(cam);
  useEffect(() => { setWantCam(null); }, [userOff]);

  useEffect(() => {
    if (!forgetArm) return undefined;
    const t = setTimeout(() => setForgetArm(false), 3000);
    return () => { clearTimeout(t); };
  }, [forgetArm]);

  useEffect(() => {
    if (!owner) setForgetArm(false);
  }, [owner]);

  const leaving = !pointerInside && !pinned;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    if (!leaving) return undefined;
    const t = setTimeout(() => onCloseRef.current(), AUTO_CLOSE_MS);
    return () => { clearTimeout(t); };
  }, [leaving]);

  const mic = v?.mic || {};
  const cpu = Math.round((v?.cpu || 0) + (v?.ui_cpu || 0));
  const ram = (v?.ram_mb || 0) + (v?.ui_ram_mb || 0);
  const ramLabel = ram >= 1000 ? `${(ram / 1000).toFixed(1)} GB` : `${ram} MB`;
  const pct = Math.round((u?.progress || 0) * 100);
  const bad = problems(v, u);
  const activeUpd = ["downloading", "ready", "installing", "error"].includes(ph);
  const alerts = ph === "error" ? bad.filter((p) => !p.startsWith("Updates:")) : bad;

  const camOn = wantCam ?? !userOff;
  const toggleCam = () => {
    setWantCam(!camOn);
    bridge?.api("settings", { changes: { webcam: !camOn } }).catch(() => setWantCam(null));
  };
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
  const canCheckUpdate = !["dev", "off", "downloading", "installing", "checking"].includes(ph);

  const handleReport = () => {
    setReported(true);
    ask("make a diagnostic report");
    setTimeout(() => setReported(false), 2400);
  };

  const handleFace = () => {
    if (!owner) {
      ask("remember my face");
      return;
    }
    if (!forgetArm) {
      setForgetArm(true);
      return;
    }
    setForgetArm(false);
    ask("forget my face");
  };

  return (
    <motion.div
      onMouseMove={spot}
      initial={{ opacity: 0, y: -6, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -6, scale: 0.98 }}
      transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
      className={`spot pointer-events-auto relative w-[340px] max-w-[calc(100vw-24px)] overflow-hidden rounded-2xl ${surface}`}
    >
      {/* Leave auto-close hairline: hidden while hovered or pinned so the top glass highlight stays crisp */}
      <div className={`h-[2px] w-full overflow-hidden transition-opacity duration-150 ${leaving ? "bg-white/[0.05] opacity-100" : "opacity-0"}`}>
        <motion.div
          key={leaving ? "run" : "hold"}
          initial={{ scaleX: 1 }}
          animate={{ scaleX: leaving ? 0 : 1 }}
          transition={{ duration: leaving ? AUTO_CLOSE_MS / 1000 : 0.15, ease: "linear" }}
          className="h-full w-full origin-left bg-sky-400/75"
        />
      </div>

      {/* Header: dot + health label + version | inline update check + Pin + Close */}
      <div className="flex h-10 items-center gap-2 border-b border-white/[0.06] px-3">
        <div className="flex min-w-0 items-center gap-2 text-[12.5px]">
          <span className={`size-1.5 shrink-0 rounded-full ${bad.length ? "bg-amber-400" : "bg-emerald-400"}`} />
          <span className="whitespace-nowrap font-medium text-neutral-100">
            {bad.length ? `${bad.length} ${bad.length === 1 ? "issue" : "issues"}` : "All good"}
          </span>
          <button type="button" onClick={() => bridge?.openTimeline("timeline", { news: "auto" })} title="What's new"
            className="whitespace-nowrap rounded-full px-1.5 py-0.5 text-[11.5px] tabular-nums text-neutral-500 transition-colors duration-150 hover:bg-white/[0.08] hover:text-neutral-100">
            v{u?.version || "?"}
          </button>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          {!activeUpd && ph === "checking" && (
            <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-white/[0.05] px-2 py-[2px] text-[11px] text-neutral-300">
              <RefreshCw size={10.5} className="animate-spin text-sky-300" /> Checking…
            </span>
          )}
          {!activeUpd && canCheckUpdate && (
            <button
              type="button"
              onClick={() => bridge?.updateCheck?.()}
              title={u?.checked ? `Last checked ${ago(u.checked)}` : "Check for updates"}
              className="btn px-2 py-[2px] text-[11px] text-neutral-300 hover:text-white"
            >
              {justChecked ? (
                <>
                  <Check size={10.5} className="text-sky-300" /> Up to date
                </>
              ) : (
                <>
                  <RefreshCw size={10.5} /> Check updates
                </>
              )}
            </button>
          )}
          {!activeUpd && ph === "dev" && (
            <span
              title="Development copy — updates run in installed builds"
              className="whitespace-nowrap rounded-full bg-white/[0.04] px-2 py-[2px] text-[10.5px] text-neutral-500"
            >
              Dev
            </span>
          )}
          <button
            type="button"
            onClick={() => setPinned((p) => !p)}
            aria-label={pinned ? "Unpin status" : "Pin status open"}
            title={pinned ? "Pinned open (click to allow auto-close)" : "Pin open (disables 4.5s auto-close)"}
            className={`flex size-6 items-center justify-center rounded-full transition-colors ${pinned ? "bg-sky-400/18 text-sky-300" : "text-neutral-400 hover:bg-white/[0.08] hover:text-neutral-100"}`}
          >
            <Pin size={12} />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex size-6 items-center justify-center rounded-full text-neutral-400 transition-colors hover:bg-white/[0.08] hover:text-neutral-100"
          >
            <X size={13} />
          </button>
        </div>
      </div>

      {/* Conditional active update banner: 0 px height when idle/up to date */}
      {ph === "downloading" && (
        <div className="mx-2.5 mt-2 rounded-xl bg-sky-400/[0.08] px-2.5 py-2">
          <div className="flex items-center justify-between gap-2 text-[11.5px]">
            <span className="flex min-w-0 items-center gap-1.5 truncate font-medium text-neutral-100">
              <Download size={12.5} className="shrink-0 text-sky-300" />
              Downloading v{u?.latest}
            </span>
            <span className="shrink-0 tabular-nums text-sky-300">{pct}%</span>
          </div>
          <div className="mt-1.5 h-[2px] w-full overflow-hidden rounded-full bg-white/[0.08]">
            <div className="h-full rounded-full bg-sky-400 transition-[width] duration-300" style={{ width: `${Math.max(4, pct)}%` }} />
          </div>
        </div>
      )}
      {ph === "ready" && (
        <div className="mx-2.5 mt-2 flex items-center justify-between gap-2 rounded-xl bg-sky-400/[0.09] px-2.5 py-2">
          <span className="flex min-w-0 items-center gap-1.5 truncate text-[12px] font-medium text-neutral-100">
            <Download size={13} className="shrink-0 text-sky-300" />
            Jimmy v{u?.latest} ready
          </span>
          <button
            type="button"
            onClick={() => bridge?.updateNow?.()}
            className="btn btn-primary shrink-0 px-2.5 py-[3px] text-[11.5px] font-medium"
          >
            Update now
          </button>
        </div>
      )}
      {ph === "installing" && (
        <div className="mx-2.5 mt-2 flex items-center gap-1.5 rounded-xl bg-sky-400/[0.08] px-2.5 py-2 text-[11.5px] text-neutral-200">
          <RefreshCw size={12} className="shrink-0 animate-spin text-sky-300" />
          Installing Jimmy v{u?.latest}…
        </div>
      )}
      {ph === "error" && (
        <div className="mx-2.5 mt-2 flex items-center justify-between gap-2 rounded-xl bg-amber-400/[0.08] px-2.5 py-2">
          <span className="truncate text-[11.5px] text-amber-200" title={u?.error || undefined}>
            Couldn&apos;t check for updates
          </span>
          <button type="button" onClick={() => bridge?.updateCheck?.()} className="btn shrink-0 px-2 py-[2px] text-[11px]">
            Retry
          </button>
        </div>
      )}

      {/* Conditional alert strip (skips duplicate Updates error when shown above) */}
      {alerts.length > 0 && (
        <ul className="mx-2.5 mt-2 space-y-0.5 rounded-xl bg-amber-400/[0.08] px-2.5 py-1.5 text-[11.5px] leading-snug text-amber-100/90">
          {alerts.map((p) => (
            <li key={p} className="flex gap-1.5">
              <span className="text-amber-300">•</span>
              <span className="line-clamp-2">{p}</span>
            </li>
          ))}
        </ul>
      )}

      {/* Body: 5 flat single-line rows on one plane, divider between controls and telemetry */}
      {!v ? (
        <div className="flex items-center gap-2 px-3 py-5 text-[12px] text-neutral-500">
          <LoaderCircle size={13} className="animate-spin" /> Waiting for first reading…
        </div>
      ) : (
        <div className="px-1.5 py-1.5">
          <Row
            icon={
              listening ? <Ring until={v.listen_until} size={14} />
              : !mic.on || mic.paused ? <MicOff size={13.5} className="text-amber-300/90" />
              : <Mic size={13.5} className="text-neutral-500" />
            }
            label="Listening"
            value={
              mic.paused ? <span className="text-amber-200">Paused</span>
              : mic.starting ? "Starting…"
              : !mic.on ? <span className="text-amber-200">Mic off</span>
              : mic.call?.length ? <span className="text-amber-200">On a call</span>
              : listening ? <span className="tabular-nums text-sky-300">Just talk · {left(v.listen_until)}s</span>
              : "Say “Jimmy”"
            }
            title={mic.call?.length ? `${mic.call.join(", ")} has the mic: say “Jimmy” first` : listening ? "No name needed until the ring runs out" : undefined}
            right={
              <>
                {mic.call?.length > 0 && (
                  <button type="button" onClick={() => ask("I'm not on a call")} className="btn px-2 py-[2px] text-[11px]">Not a call</button>
                )}
                <button type="button" onClick={() => bridge?.api(mic.paused ? "resume" : "pause", { minutes: 120 })} className="btn px-2.5 py-[2px] text-[11px]">
                  {mic.paused ? "Resume" : "Pause 2h"}
                </button>
              </>
            }
          />
          <Row
            icon={
              !camOn ? <CameraOff size={13.5} className="text-neutral-500" />
              : <Camera size={13.5} className={fault ? "text-amber-300/90" : cam.contact ? "text-sky-300" : "text-neutral-500"} />
            }
            label="Camera"
            value={fault ? <span className="text-amber-200">{camVal}</span> : camVal}
            title={camTitle || undefined}
            right={
              <>
                {camOn && cam.on && !idle && cam.released && (
                  <button type="button" onClick={() => ask("take the camera back")} className="btn btn-primary px-2 py-[2px] text-[11px]">Take back</button>
                )}
                {camOn && fault && (
                  <button type="button" onClick={() => ask("fix the camera")} className="btn btn-primary px-2 py-[2px] text-[11px]"><Wrench size={10} /> Fix</button>
                )}
                <input
                  type="checkbox"
                  role="switch"
                  className="switch"
                  checked={camOn}
                  onChange={toggleCam}
                  aria-label="Use the camera"
                  title={camOn ? "Stop using the camera" : "Use the camera"}
                />
              </>
            }
          />
          <Row
            icon={
              v.capture?.curtain ? <EyeOff size={13.5} className="text-neutral-500" />
              : <Monitor size={13.5} className={v.capture?.paused ? "text-amber-300/90" : "text-neutral-500"} />
            }
            label="Capture"
            value={
              v.capture?.curtain ? "Curtain down"
              : v.capture?.paused ? <span className="text-amber-200">Paused</span>
              : <>Remembering <span className="tabular-nums text-neutral-500">· {v.capture?.frames || 0}</span></>
            }
            right={
              <button type="button" onClick={() => bridge?.api("curtain", { on: !v.capture?.curtain })} className="btn px-2.5 py-[2px] text-[11px]">
                {v.capture?.curtain ? "Lift" : "Curtain"}
              </button>
            }
          />

          <div className="mx-2 my-1 h-px bg-white/[0.05]" />

          <Row
            icon={<Sparkles size={13.5} className={b.online === false || failing ? "text-amber-300/90" : "text-neutral-500"} />}
            label="Brain"
            value={
              b.online === false ? <span className="text-amber-200">Offline</span>
              : failing ? <span className="text-amber-200">Error · backup</span>
              : model || "Online"
            }
            title={b.error ? `Last error${b.error_at ? ` ${ago(b.error_at)}` : ""}: ${b.error}` : undefined}
            right={b.answered_at ? <span className="tabular-nums text-[11px] text-neutral-500">{ago(b.answered_at)}</span> : null}
          />
          <Row
            icon={<Activity size={13.5} className={cpu >= busyCpu ? "text-amber-300/90" : "text-neutral-500"} />}
            label="Load"
            value={
              <span className="tabular-nums">
                {cpu}% <span className="text-neutral-500">· {ramLabel}</span>
              </span>
            }
            title={`voice + memory ${v.ram_mb} MB · screen ${v.ui_ram_mb || 0} MB`}
            right={<Spark data={hist} />}
          />
        </div>
      )}

      {/* Uncramped 3-item footer: Send report | Face + Settings */}
      <div className="flex h-10 items-center justify-between gap-2 border-t border-white/[0.06] bg-white/[0.02] px-3">
        <button
          type="button"
          onClick={handleReport}
          className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1 text-[11.5px] font-medium transition-colors active:scale-[0.97] ${
            bad.length > 0
              ? "bg-amber-400/16 text-amber-200 hover:bg-amber-400/24"
              : "bg-sky-400/14 text-sky-200 hover:bg-sky-400/22 hover:text-white"
          }`}
        >
          {reported ? <Check size={12} className="text-sky-300" /> : <FileText size={12} />}
          {reported ? "Report sent" : "Send report"}
        </button>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={handleFace}
            title={
              !owner ? "Remember my face, so the curtain knows you"
              : forgetArm ? "Click again to forget your face"
              : "Face remembered — click to forget"
            }
            className={`btn px-2.5 py-1 text-[11.5px] ${
              forgetArm ? "bg-amber-400/18 text-amber-200 hover:bg-amber-400/26"
              : owner ? "bg-white/[0.09] text-neutral-100"
              : ""
            }`}
          >
            <ScanFace size={12} /> {forgetArm ? "Forget?" : owner ? "Face ✓" : "Face"}
          </button>
          <button
            type="button"
            onClick={() => { bridge?.openTimeline("settings"); onClose(); }}
            aria-label="Settings"
            title="Settings"
            className="flex size-7 shrink-0 items-center justify-center rounded-full bg-white/[0.06] text-neutral-300 transition-colors hover:bg-white/[0.12] hover:text-white"
          >
            <Settings size={13} />
          </button>
        </div>
      </div>
    </motion.div>
  );
}
