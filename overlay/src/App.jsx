import { Component, useEffect, useCallback, useLayoutEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  Activity, AppWindow, ArrowRight, BarChart3, Bell, Brain, CalendarClock, Check, Clock, Ear, ExternalLink, Eye, EyeOff, Globe, History, Keyboard, Lightbulb, Loader2, Map as MapIcon, MessageCircle, MonitorSmartphone, MousePointer2, MoveRight, Pause, Play, Power, RotateCcw, ScanFace, ShieldCheck, Sparkles, Target, Timer, Trash2, X,
} from "lucide-react";
import Answer from "./Answer.jsx";
import { StepsFloat } from "./Templates.jsx";
import { Dock, Signals, spot } from "./Dock.jsx";
import Curtain from "./Curtain.jsx";
import { watchPointer } from "./pointer.js";
import { VirtualCursor } from "./Cursor.jsx";   // D78
import { KINDS, TRY } from "./Help.jsx";   // 1.0.7: each card kind in words, with its own colour

const CARD_MS = 12_000;      // a card fades on its own; × is the only real dismissal
// D96: as long as it takes to read, no longer. An answer: 8 to 25 s; a line on the pill: 2 to 7 s.
const reading = (text, least, most) => Math.max(least, Math.min(most, 1400 + (text || "").split(/\s+/).length * 330));
const MAX_CARDS = 2;          // D35: fewer things on screen at once
const bridge = window.jimmy; // from preload.cjs: events in, actions out

// Everything except the pill, cards and answer panels lets clicks through (pointer.js).

const surface = "glass";     // 1.0.7: index.css, near-black with a lit edge

// What typing offers before you've typed anything (D31). Filtered as you type.
const SUGGEST = [
  { label: "How was my day?", icon: BarChart3 },
  { label: "Show status", icon: Activity },
  { label: "What's on my screen?", icon: MonitorSmartphone },
  { label: "What was I doing an hour ago?", icon: History },
  { label: "Focus on…", fill: "focus on ", icon: Target },
  { label: "Pause for 30 minutes", icon: Pause },
  { label: "Plan a trip to…", fill: "plan 2 days in ", icon: MapIcon },
];
const FLASH_ICON = {
  close_ui: X, copy_screen: Check, volume: MessageCircle, presence: Eye, enrol: ScanFace, unenrol: ScanFace,
  pause: Pause, resume: Play, focus: Target, unfocus: Target, open: ExternalLink, show: X, nav: MoveRight,
  remind: Bell, reminders: Bell, unremind: Bell, curtain: EyeOff, uncurtain: Eye, open_url: Globe,
  timer: Timer, timers: Timer, untimer: Timer, forget: Trash2, eyes: Eye, calibrate: Eye, notcall: Eye,
  // D41
  heard: Ear, skip: EyeOff, click: MousePointer2, type: Keyboard, open_app: AppWindow, act: MousePointer2,
  reminder_update: Bell, reminder_delete: Bell, goal_add: Target, list_goals: Target, goal_done: Target,
  goal_update: Target, goal_delete: Target, remember: Brain, list_memories: Brain, memory_update: Brain,
  memory_delete: Brain,
  bin: Trash2, say: MessageCircle,
};
const FLASH_WARN = new Set(["skip"]);

// "today 15:02", "yesterday 09:10", "Tue 15:02", "12 Nov": when the card's evidence is from.
function whenSeen(ts) {
  const d = new Date(ts), now = new Date();
  const t = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const days = Math.round((new Date(now.toDateString()) - new Date(d.toDateString())) / 864e5);
  if (days === 0) return `today ${t}`;
  if (days === 1) return `yesterday ${t}`;
  if (days > 1 && days < 7) return `${d.toLocaleDateString([], { weekday: "short" })} ${t}`;
  return d.toLocaleDateString([], { day: "numeric", month: "short" });
}

// "Thinking…" with a wave of light through it: each letter's opacity, nothing else.
function Shine({ text }) {
  return (
    <span className="shine" aria-label={text}>
      {[...text].map((c, i) => <span key={i} aria-hidden style={{ animationDelay: `${i * 0.06}s` }}>{c}</span>)}
    </span>
  );
}

// D96: which model is being asked, the moment it is. Asking another flips the name over, so a slow
// one is seen, not explained.
function ModelChip({ model }) {
  return (
    <span className="relative inline-flex h-5 items-center overflow-hidden rounded-full bg-white/[0.07] px-2 text-[11px] text-neutral-300" title={`Asking ${model.name}, ${model.by}`}>
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span key={model.name} initial={{ y: 14, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -14, opacity: 0 }}
          transition={{ duration: 0.22, ease: [0.165, 0.84, 0.44, 1] }} className="flex items-center gap-1">
          <Sparkles size={10} className="text-sky-300" /> {model.name}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}

// A render error in one panel must never blank the whole overlay (D26: one did,
// taking the pill with it). The panel is dropped, the error logged to the
// `ambient run` terminal, and everything else keeps working.
class Guard extends Component {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(err) { console.error(`panel failed: ${err?.message || err}`); this.props.onError?.(); }
  componentDidUpdate(prev) { if (prev.resetKey !== this.props.resetKey && this.state.failed) this.setState({ failed: false }); }
  render() { return this.state.failed ? null : this.props.children; }
}

// D82: "until I resume" is a pause years long (bus.PAUSE_OPEN_MS).
const pausedFor = (until, end) => (until - Date.now() > 365 * 86_400_000 ? "until you resume" : end(span(until - Date.now())));
const PAUSES = [[15, "15 min"], [60, "1 hour"], [120, "2 hours"], [-1, "Until I resume"]];

function span(ms) {
  const m = Math.max(0, Math.round(ms / 60_000));
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
}

function PillButton({ onClick, label, children, danger, active }) {
  return (
    <button
      type="button"
      onClick={onClick} aria-label={label} title={label}
      className={`btn shrink-0 px-2.5 py-[3px] active:scale-[0.95] ${
        danger ? "bg-rose-500/85 text-white hover:bg-rose-400/90"
        : active ? "bg-sky-400/20 text-sky-200 hover:bg-sky-400/28 hover:text-sky-100"
        : ""
      }`}
    >
      {children}
    </button>
  );
}

function PillIconButton({ onClick, label, children, active, violet, danger, onTip }) {
  return (
    <button
      type="button"
      onClick={onClick} aria-label={label}
      onMouseEnter={() => onTip?.(label)}
      onMouseLeave={() => onTip?.("")}
      onFocus={() => onTip?.(label)}
      onBlur={() => onTip?.("")}
      className={`flex size-6 shrink-0 items-center justify-center rounded-full transition-colors duration-150 active:scale-[0.93] ${
        danger ? "bg-rose-500/85 text-white hover:bg-rose-400/90"
        : active ? "bg-sky-400/20 text-sky-200 hover:bg-sky-400/28"
        : violet ? "bg-violet-400/20 text-violet-200 hover:bg-violet-400/28"
        : "bg-white/[0.06] text-neutral-300 hover:bg-white/[0.13] hover:text-white"
      }`}
    >
      {children}
    </button>
  );
}

function Equalizer() {
  return (
    <span className="eq flex h-3 w-[14px] items-end gap-[2px]" aria-hidden>
      {[0, 1, 2, 3].map((i) => <span key={i} className="block h-full w-[2px] rounded-full bg-sky-400" />)}
    </span>
  );
}

// D39: timers (and reminders due within the hour) count down on the pill, so they're
// in view whatever window you're in. Gone a few seconds after they ring.
function Timers({ timers }) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!timers.length) return undefined;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [timers.length]);
  return timers.filter((t) => t.due - Date.now() > -5000).map((t) => {
    const left = Math.max(0, Math.round((t.due - Date.now()) / 1000));
    const h = Math.floor(left / 3600), m = Math.floor((left % 3600) / 60), s = String(left % 60).padStart(2, "0");
    const clock = h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
    const label = t.text.endsWith("timer") ? t.text.split(", ").slice(0, -1).join(", ") : t.text;
    return (
      <span key={t.id} title={t.text}
        className={`flex items-center gap-1 rounded-full px-2 py-0.5 text-[11.5px] tabular-nums
          ${left <= 10 ? "bg-rose-400/20 text-rose-100" : "bg-amber-400/15 text-amber-100"}`}>
        <Timer size={11} className="shrink-0" /> {clock}
        {label && <span className="max-w-[150px] truncate text-amber-200/70">{label}</span>}
      </span>
    );
  });
}

function Pill({ state, mood, prompt, typing, setTyping, flash, model, question, onReply, recent, onAsk, answerOpen, enrolOpen, watched, curtain, contact, quiet }) {
  const [open, setOpen] = useState(false);
  const [pointerInside, setPointerInside] = useState(false);
  // 1.0.10: the pill opens after the pointer rests on it, not as one passes over it (a game's
  // hidden cursor drifting to the top used to throw it open).
  const openTimer = useRef(null);
  const closeTimer = useRef(null);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(-1);
  const [armed, setArmed] = useState(false);     // Quit asks twice
  const [pausing, setPausing] = useState(false); // D89: just paused: the other lengths are on offer
  const [chosen, setChosen] = useState(0);
  const [tip, setTip] = useState("");            // instant label for icon-only pill buttons
  const [dock, setDock] = useState(false);       // D66: the status dock (D67: it and the signals
                                                 // read the vitals themselves; the pill doesn't re-render)
  useEffect(() => {
    return bridge?.onEvent((ev) => { if (ev.type === "dock") setDock(!!ev.open); });
  }, []);
  useEffect(() => {
    return () => { clearTimeout(openTimer.current); clearTimeout(closeTimer.current); };
  }, []);
  useEffect(() => {
    if (typing || answerOpen || enrolOpen) {
      setDock(false);
      setTip("");
    }
  }, [typing, answerOpen, enrolOpen]);
  useEffect(() => {
    if (!open || dock || typing) setTip("");
    if (!open || typing) setPausing(false);
  }, [open, dock, typing]);
  // The pill's width follows its content. 2.2.5: written straight to the element before the frame
  // is painted; through React state it came a render late, so it set off towards the old width
  // and then changed its mind. offsetWidth ignores animation scale.
  const shape = useRef({});
  const held = useRef(0), first = useRef(0);
  const pillEl = useRef(null);
  const innerEl = useRef(null);
  const fit = useCallback(() => {
    const p = pillEl.current, el = innerEl.current;
    if (!p || !el) return;
    const { typing: t, compact: c, menu } = shape.current;
    el.style.minWidth = "";
    const inner = el.offsetWidth;
    // D89: while its menu is open the pill only grows, and only to the left (the margin), with its buttons
    // at the right edge. It is centred, so every change of text or menu slid the buttons away from the
    // mouse, or another one under it: "Don't pause" landed where Pause had been.
    held.current = !t && !c && menu ? Math.max(held.current, Math.min(window.innerWidth - 24, inner + 24)) : 0;
    first.current = held.current && (first.current || held.current);
    // Pinned right while an open pill widens. Not while it opens (2.8.1): the contents then began
    // far outside it and slid in.
    p.style.justifyContent = held.current > first.current ? "flex-end" : "";
    p.style.marginRight = `${held.current - first.current}px`;
    if (held.current > inner + 24) {
      el.style.minWidth = `${held.current - 24}px`;
      p.style.width = `${held.current}px`;
      p.style.paddingInline = "12px";
      return;
    }
    const w = t ? Math.min(460, Math.max(300, window.innerWidth - 24))
      : c ? Math.max(44, inner + 16) : Math.min(window.innerWidth - 24, inner + 24);
    p.style.width = `${w}px`;
    p.style.paddingInline = `${t ? 12 : Math.max(8, (w - inner) / 2)}px`;
  }, []);
  // A callback ref: the pill leaves the page in a game and comes back as a new element. The
  // observer is for what changes without the pill rendering (the signals, a timer).
  const observer = useRef(null);
  const innerRef = useCallback((el) => {
    observer.current?.disconnect();
    innerEl.current = el;
    if (!el) return;
    // Next frame: fit() changes what is observed, and doing that in here is a "ResizeObserver loop".
    observer.current = new ResizeObserver(() => requestAnimationFrame(fit));
    observer.current.observe(el);
  }, [fit]);
  useLayoutEffect(fit);
  const input = useRef(null);
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => { if (typing) setTimeout(() => input.current?.focus(), 30); }, [typing]);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 3000);
    return () => clearTimeout(t);
  }, [armed]);
  useEffect(() => { setSel(-1); }, [q]);

  const paused = state.paused;
  const [voice, setVoice] = useState(0);         // D87: counts voices heard: each one is a ring around the dot
  useEffect(() => {
    const on = () => setVoice((n) => n + 1);
    window.addEventListener("jimmy-voice", on);
    return () => window.removeEventListener("jimmy-voice", on);
  }, []);
  const startTyping = (prefill = "") => { setQ(prefill); setTyping(true); bridge?.focusAsk(); };
  const done = () => { setTyping(false); setQ(""); bridge?.releaseFocus(); };
  const send = (text) => { if (text.trim()) onAsk(text.trim()); done(); };
  const needle = q.toLowerCase().trim();
  const items = [...recent.map((r) => ({ label: r, icon: Clock, recent: true })), ...SUGGEST]
    .filter((s, i, all) => all.findIndex((x) => x.label.toLowerCase() === s.label.toLowerCase()) === i)
    .filter((s) => !needle || (s.label.toLowerCase().includes(needle) && s.label.toLowerCase() !== needle))
    .slice(0, 6);
  const choose = (s) => {
    if (s.fill) { setQ(s.fill); input.current?.focus(); } else send(s.label);
  };
  const onKey = (e) => {
    if (e.key === "Escape") done();
    else if (e.key === "ArrowDown" && items.length) { e.preventDefault(); setSel((s) => (s + 1) % items.length); }
    else if (e.key === "ArrowUp" && items.length) { e.preventDefault(); setSel((s) => (s <= 0 ? items.length - 1 : s - 1)); }
    else if (e.key === "Tab" && items.length) { e.preventDefault(); const s = items[Math.max(sel, 0)]; setQ(s.fill || s.label); }
  };
  const submit = (e) => {
    e.preventDefault();
    if (sel >= 0 && items[sel]) choose(items[sel]);
    else send(q);
  };

  const status = curtain ? <span className="text-neutral-300">Curtain down</span>
    : paused ? <span className="text-amber-300/90">Paused · {pausedFor(state.paused_until, (t) => `${t} left`)}</span>
    : mood === "listening" ? <span className="text-sky-200">{prompt || "Listening… ask away"}</span>
    : mood === "thinking" ? <span className="flex items-center gap-2"><Shine text="Thinking…" />{model && <ModelChip model={model} />}</span>
    : mood === "answering" ? <Shine text="Answering…" />
    : <span className="text-neutral-400">Listening</span>;
  const dot = curtain ? "bg-neutral-500" : paused ? "bg-amber-400" : mood ? "bg-sky-400" : "bg-emerald-400";
  // D35: idle, the pill is just a dot, so it doesn't sit on other apps' tab bars and
  // title bars. Anything happening (or your pointer) brings the whole pill back.
  const timers = (state.timers || []).filter((t) => t.due - Date.now() > -5000);
  const compact = !open && !dock && !typing && !flash && !question && !mood && !watched && !answerOpen && !timers.length;
  // 1.0.10: a game or a full-screen video in front: no pill until something happens (you say
  // "Jimmy", a reminder or a timer rings); Windows keeps its own notifications back the same way.
  shape.current = { typing, compact, menu: open || dock };
  if (quiet && compact) return null;
  // D89: one press pauses, for the hotkey's two hours, and the same button in the same place is now
  // Resume; other lengths appear beside it. The second press of a double click is ignored.
  const pauseButton = (
    <PillIconButton label={paused ? "Resume · Ctrl+Alt+J" : "Pause for 2 hours · Ctrl+Alt+J"} active={paused} onTip={setTip}
      onClick={(e) => {
        if (e.detail > 1) return;
        setTip(""); setPausing(!paused); setChosen(120);
        bridge?.api(paused ? "resume" : "pause", { minutes: 120 });
      }}>
      {paused ? <Play size={12} /> : <Pause size={12} />}
    </PillIconButton>
  );
  const quitButton = armed ? (
    <PillButton label="Click again to quit" danger onClick={() => bridge?.api("quit")}>
      <Power size={12} /> Sure?
    </PillButton>
  ) : (
    <PillIconButton label="Quit Jimmy" onTip={setTip} onClick={() => setArmed(true)}>
      <Power size={12} />
    </PillIconButton>
  );
  const FlashIcon = flash ? FLASH_ICON[flash.icon] || Check : null;

  return (
    <div className="pointer-events-none absolute inset-x-0 top-[6px] flex flex-col items-center">
      {/* One hover area for the pill and the Dock, so moving between them never flickers. 2.8.1: only
          they take the mouse; the wrapper's own box (beside the pill, around a label) swallowed clicks. */}
      <div className="flex flex-col items-center"
        onMouseEnter={() => {
          setPointerInside(true);
          clearTimeout(closeTimer.current);
          clearTimeout(openTimer.current);
          openTimer.current = setTimeout(() => setOpen(true), 250);
        }}
        onMouseLeave={() => {
          setPointerInside(false);
          clearTimeout(openTimer.current);
          clearTimeout(closeTimer.current);
          closeTimer.current = setTimeout(() => {
            setOpen(false);
            setArmed(false);
          }, 320);
        }}>
      <div
        ref={pillEl}
        onClick={() => { if (compact) { clearTimeout(openTimer.current); setOpen(true); } }}
        style={{ height: compact ? 20 : 34 }}
        className={`pill pointer-events-auto relative flex items-center justify-start overflow-hidden rounded-full text-[12px] ${surface} ${compact ? "cursor-pointer opacity-85 hover:opacity-100" : "opacity-100"}`}
      >
        {mood === "listening" && (
          // Listening: a soft sky edge, faded in (opacity only).
          <motion.span aria-hidden initial={{ opacity: 0 }} animate={{ opacity: 1 }}
            className="pointer-events-none absolute inset-0 rounded-full shadow-[inset_0_0_0_1px_rgba(56,189,248,0.45),0_0_18px_-2px_rgba(56,189,248,0.45)]" />
        )}
        <div
          ref={innerRef}
          className={`relative flex h-[34px] shrink-0 items-center gap-2 whitespace-nowrap ${typing ? "w-full" : ""}`}
        >
        <span className="flex h-3 w-[14px] shrink-0 items-center justify-center">
          {mood === "listening" ? <Equalizer /> : contact && !curtain && !paused ? (
            // D39: Jimmy sees you looking at the screen: just ask, no name needed
            <Eye size={11} className="text-sky-300" aria-label="I see you looking: just ask" />
          ) : (
            <span className="relative flex size-2">
              {!paused && mood && <span className="absolute inline-flex size-full animate-ping rounded-full bg-sky-400/60" />}
              <span className={`relative inline-flex size-2 rounded-full ${dot}`} />
              {voice > 0 && !paused && !mood && <span key={voice} aria-hidden className="voice-ring absolute -inset-1 rounded-full" />}
            </span>
          )}
        </span>
        <Signals compact={compact} onOpenDock={() => { clearTimeout(openTimer.current); setOpen(true); setDock(true); }} />
        {/* Leaving text fades where it stood while the pill closes over it; it used to vanish at once. */}
        <AnimatePresence mode="popLayout" initial={false}>
          {!compact && (
            <motion.span key="name" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }} className="flex items-center">
              {/* D92: its name opens what it's doing; the words beside it are where you type. */}
              <button type="button" aria-label="What Jimmy is doing: listening, camera, load, updates" title="What Jimmy is doing" aria-expanded={dock}
                onClick={() => setDock((d) => !d)}
                className={`-mx-1.5 rounded-full px-1.5 py-0.5 font-medium transition-colors duration-150 ${dock ? "bg-sky-400/20 text-sky-100" : "text-neutral-100 hover:bg-white/10"}`}>Jimmy</button>
            </motion.span>
          )}
          {!compact && !typing && (
            <motion.span
              key={question ? `q${question.id}` : flash ? `f${flash.id}` : `s${paused}${mood}${curtain}`}
              initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.18 }}
              className="flex items-center gap-1.5 whitespace-nowrap"
            >
              {question ? <>
                {/* D96: Jimmy's question, here instead of on a card over your work. Say it, or press it. */}
                <span className="max-w-[62vw] truncate text-neutral-50" title={question.text}>{question.text}</span>
                {question.yes ? <>
                  <button type="button" onClick={() => onReply("yes")} className="btn btn-primary px-3 py-[3px] text-[12px]">Yes</button>
                  <button type="button" onClick={() => onReply("no")} className="btn px-3 py-[3px] text-[12px]">No</button>
                </> : <button type="button" onClick={() => startTyping()} aria-label="Answer by typing" title="Say it, or type it"
                  className="flex items-center gap-1.5 rounded-full px-1.5 py-0.5 text-sky-200 hover:bg-white/10"><Equalizer /><Keyboard size={12} /></button>}
              </> : flash ? <><FlashIcon size={12} className={FLASH_WARN.has(flash.icon) ? "text-amber-300" : "text-emerald-300"} />
                <span className="max-w-[72vw] truncate text-neutral-50" title={flash.text}>{flash.text}</span>
                {flash.model && <span className="text-[11px] text-neutral-500" title="The model that answered">{flash.model}</span>}</> : paused ? status : (
                <button type="button" aria-label="Ask by typing (Ctrl+Alt+Space)" title="Type instead (Ctrl+Alt+Space)" onClick={() => startTyping()}
                  className="-mx-1.5 flex cursor-text items-center gap-1.5 rounded-full px-1.5 py-0.5 transition-colors duration-150 hover:bg-white/10">
                  {status}{(open || dock) && !mood && <Keyboard size={12} className="text-neutral-500" aria-hidden />}
                </button>
              )}
            </motion.span>
          )}
        </AnimatePresence>
        {typing && (
          <form onSubmit={submit} className="flex min-w-0 flex-1 items-center">
            <input
              ref={input} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKey} onBlur={done}
              placeholder={question && !question.yes ? question.text : "Ask anything… (Ctrl+Alt+Space)"}
              className="min-w-0 flex-1 bg-transparent text-[12.5px] text-neutral-100 outline-none placeholder:text-neutral-500"
            />
          </form>
        )}
        {watched && !typing && !compact && (
          <span className="flex items-center gap-1 rounded-full bg-amber-400/15 px-2 py-0.5 text-[11.5px] text-amber-200">
            <Eye size={11} /> Someone's looking · panels hidden
          </span>
        )}
        {!typing && <Timers timers={timers} />}
        {state.focus && !typing && !flash && !question && !curtain && !watched && !compact && (
          <span title={`Focus: ${state.focus.text}`}
            className="flex max-w-[220px] items-center gap-1 rounded-full bg-violet-400/10 px-2 py-0.5 text-[11.5px] text-violet-200">
            <Target size={11} className="shrink-0" />
            <span className="truncate">{state.focus.text}</span>
            <span className="shrink-0 text-violet-300/60">· {span(Date.now() - state.focus.ts)}</span>
          </span>
        )}
        <AnimatePresence mode="popLayout" anchorX="right" initial={false}>
          {(open || dock) && !typing && pausing && (
            <motion.div key="pause"
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }}
              className="ml-auto flex shrink-0 items-center gap-1 pl-0.5"
            >
              {PAUSES.map(([minutes, label]) => (
                <PillButton key={minutes} label={minutes > 0 ? `Pause for ${label}` : "Pause until you resume it"} active={minutes === chosen}
                  onClick={() => { setChosen(minutes); bridge?.api("pause", { minutes }); }}>{label}</PillButton>
              ))}
              {pauseButton}
              {quitButton}
            </motion.div>
          )}
          {(open || dock) && !typing && !pausing && (
            <motion.div
              key="menu"
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              className="ml-auto flex shrink-0 items-center gap-1 pl-0.5"
            >
              <PillButton label="Timeline (Ctrl+Alt+T)" onClick={() => bridge?.openTimeline("timeline")}>
                <History size={12} /> Timeline
              </PillButton>
              <PillButton label="Insights (Ctrl+Alt+I)" onClick={() => bridge?.openTimeline("insights")}>
                <BarChart3 size={12} /> Insights
              </PillButton>
              <PillButton label="Map: places, the way there, trips" onClick={() => bridge?.openTimeline("map")}>
                <MapIcon size={12} /> Map
              </PillButton>
              <PillButton label="What Jimmy is doing: listening, camera, model, load, updates" active={dock} onClick={() => setDock((d) => !d)}>
                <Activity size={12} /> Status
              </PillButton>
              <span className="mx-0.5 h-4 w-px shrink-0 bg-white/15" aria-hidden />
              {state.focus ? (
                <PillIconButton label="Clear focus" violet onTip={setTip} onClick={() => bridge?.api("focus", { text: "" })}>
                  <Target size={12} />
                </PillIconButton>
              ) : (
                <PillIconButton label="Set focus goal" onTip={setTip} onClick={() => startTyping("focus on ")}>
                  <Target size={12} />
                </PillIconButton>
              )}
              <PillIconButton label={curtain ? "Lift curtain · Ctrl+Alt+L" : "Privacy curtain · Ctrl+Alt+L"} active={curtain} onTip={setTip}
                onClick={() => bridge?.api("curtain", { on: !curtain })}>
                {curtain ? <Eye size={12} /> : <EyeOff size={12} />}
              </PillIconButton>
              {pauseButton}
              {quitButton}
            </motion.div>
          )}
        </AnimatePresence>
        </div>
      </div>
      <AnimatePresence>
        {tip && open && !dock && !typing && (
          <motion.div
            key="pill-tip"
            initial={{ opacity: 0, y: -3 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -3 }}
            transition={{ duration: 0.12 }}
            className="pointer-events-none mt-1.5 rounded-full bg-neutral-950/90 px-2.5 py-0.5 text-[11px] text-neutral-200 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.09),0_8px_20px_-6px_rgba(0,0,0,0.7)]"
          >
            {tip}
          </motion.div>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {dock && !typing && (
          <motion.div key="dock-wrap" className="pointer-events-auto pt-2" exit={{ opacity: 0, y: -4, transition: { duration: 0.14 } }}>
            <Dock surface={surface} owner={!!state.owner} pointerInside={pointerInside}
              onClose={() => setDock(false)} />
          </motion.div>
        )}
      </AnimatePresence>
      </div>
      <AnimatePresence>
        {typing && (
          <motion.div
            key="suggest"
            onMouseMove={spot}
            initial={{ opacity: 0, y: -6, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            className={`spot pointer-events-auto mt-2 w-[460px] max-w-[calc(100vw-24px)] overflow-hidden rounded-2xl p-1.5 ${surface}`}
          >
            {items.map((s, i) => {
              const Icon = s.icon;
              return (
                <button
                  key={s.label} type="button"
                  onMouseDown={(e) => { e.preventDefault(); choose(s); }}    // before the input blurs
                  onMouseEnter={() => setSel(i)}
                  className={`flex w-full items-center gap-2.5 rounded-xl px-2 py-1.5 text-left text-[12.5px] transition-colors duration-100
                    ${sel === i ? "bg-white/[0.08] text-neutral-50" : "text-neutral-300"}`}
                >
                  <span className={`disc size-6 ${sel === i ? "bg-sky-400/18 text-sky-300" : "text-neutral-400"}`}><Icon size={12} /></span>
                  <span className="truncate">{s.label}</span>
                  {s.recent && <span className="ml-auto text-[10.5px] text-neutral-600">recent</span>}
                </button>
              );
            })}
            <div className="mt-1 flex flex-wrap items-center gap-1.5 border-t border-white/[0.06] px-2 pb-1 pt-1.5 text-[11px] text-neutral-400">
              <span className="flex items-center gap-1 text-sky-300"><Sparkles size={11} /> Try saying</span>
              {TRY.slice(0, 3).map((t) => (
                <button key={t} type="button" onMouseDown={(e) => { e.preventDefault(); send(t); }}
                  className="btn py-[2px] text-[11px]">&ldquo;{t}&rdquo;</button>
              ))}
              <button type="button" onMouseDown={(e) => { e.preventDefault(); done(); bridge?.openTimeline("help"); }}
                className="btn btn-ghost py-[2px] text-[11px]">
                Everything <ArrowRight size={10} />
              </button>
            </div>
            <div className="mt-0.5 flex flex-wrap gap-3 rounded-xl bg-white/[0.03] px-2.5 py-1.5 text-[10.5px] text-neutral-500">
              <span className="flex items-center gap-1"><kbd className="rounded bg-white/[0.08] px-1 py-px font-mono text-[10px] text-neutral-300 shadow-[inset_0_-1px_0_rgba(255,255,255,0.08)]">↑↓</kbd> choose</span>
              <span className="flex items-center gap-1"><kbd className="rounded bg-white/[0.08] px-1 py-px font-mono text-[10px] text-neutral-300 shadow-[inset_0_-1px_0_rgba(255,255,255,0.08)]">Tab</kbd> fill</span>
              <span className="flex items-center gap-1"><kbd className="rounded bg-white/[0.08] px-1 py-px font-mono text-[10px] text-neutral-300 shadow-[inset_0_-1px_0_rgba(255,255,255,0.08)]">Enter</kbd> ask</span>
              <span className="flex items-center gap-1"><kbd className="rounded bg-white/[0.08] px-1 py-px font-mono text-[10px] text-neutral-300 shadow-[inset_0_-1px_0_rgba(255,255,255,0.08)]">Esc</kbd> close</span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// 1.0.7: one primary action per card, picked from its kind, its moment (`at`) and its page (`url`).
function primaryAction(card) {
  const open = (ts) => () => bridge?.openTimeline("timeline", { ts, find: card.find || "" });   // D92: `find` is lit in the picture
  switch (card.kind) {
    case "SUGGEST": return card.focus ? [Check, "Yes, focus on it", () => bridge?.api("focus", { text: card.focus })] : null;
    case "FOCUS": return [Target, "I'm done with that", () => bridge?.api("focus", { text: "" })];
    case "REMIND": return [Check, "Done", null];
    case "MIC": return [Ear, "Set it up", () => bridge?.openTimeline("settings", { page: "voicesetup" })];
    case "RECAP": return [BarChart3, "See my day", () => bridge?.openTimeline("insights")];
    case "DEADLINE": return card.at ? [ExternalLink, "Where I saw it", open(card.at)] : card.url ? [Globe, "Open the page", () => bridge?.openUrl(card.url)] : null;
    case "RESUME": return card.url ? [Globe, "Pick up there", () => bridge?.openUrl(card.url)] : card.at ? [RotateCcw, "Show where I was", open(card.at)] : null;
    default: return card.url ? [Globe, "Open the page", () => bridge?.openUrl(card.url)] : card.at ? [History, "Show me then", open(card.at)] : null;
  }
}

function Card({ card, onGone, onDismiss, away }) {
  const kind = KINDS[card.kind] || KINDS.RECALL;
  const total = kind.ms || CARD_MS;
  const [hover, setHover] = useState(false);
  const held = hover || away;                  // hovering, or you're not here: the card waits
  const left = useRef(total);
  useEffect(() => {
    if (held) return;
    const started = Date.now();
    const t = setTimeout(onGone, left.current);
    return () => { clearTimeout(t); left.current -= Date.now() - started; };
  }, [held]);

  const Icon = kind.icon;
  // The header says when the card's evidence is from (`at`), else when the card came.
  const seen = card.at && Math.abs(card.at - card.ts) > 60_000 ? `from ${whenSeen(card.at)}` : whenSeen(card.ts);
  const used = (fn) => () => { bridge?.api("card_used", { id: card.id }); fn?.(); onGone(); };
  const act = primaryAction(card);
  const ActIcon = act?.[0];
  const detail = card.detail || card.why;     // `detail`: one line written by code (1.0.7); older Pythons send only `why`

  return (
    <motion.div
      layout
      initial={{ opacity: 0, x: 28, scale: 0.98 }}
      animate={{ opacity: 1, x: 0, scale: 1 }}
      exit={{ opacity: 0, x: 28, transition: { duration: 0.18 } }}
      transition={{ type: "spring", stiffness: 420, damping: 34 }}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onMouseMove={spot}
      className={`spot group pointer-events-auto relative w-[290px] overflow-hidden rounded-2xl p-3 ${surface}`}
    >
      {/* The kind's colour, as a soft glow from the corner: which card this is, before reading it. */}
      <div aria-hidden className="pointer-events-none absolute -left-16 -top-20 size-56 rounded-full opacity-[0.16] blur-2xl"
        style={{ background: kind.color }} />
      <div className="relative flex items-center gap-2.5">
        <span className="disc size-7" style={{ background: `${kind.color}24`, color: kind.color }}>
          <Icon size={14} />
        </span>
        <div className="min-w-0 leading-tight">
          <div className="text-[12px] font-semibold" style={{ color: kind.color }}>{kind.label}</div>
          <div className="text-[11px] tabular-nums text-neutral-500">{seen}</div>
        </div>
        <button
          onClick={onDismiss}
          aria-label="Dismiss" title="Not now (quiets cards for a while)"
          className="ml-auto flex size-6 items-center justify-center rounded-full text-neutral-500 transition duration-150 hover:bg-white/10 hover:text-neutral-100"
        >
          <X size={13} />
        </button>
      </div>
      <p className="relative mt-2 text-[14px] font-semibold leading-snug tracking-[-0.005em] text-neutral-50">{card.line}</p>
      {/* D96: one line on arrival; why, and what to do about it, when you point at it. */}
      {hover && detail && <p className="relative mt-1 line-clamp-2 text-[12.5px] leading-snug text-neutral-400" title={detail}>{detail}</p>}
      {act && hover && (
        <div className="relative mt-3 flex items-center">
          <button type="button" onClick={used(act[2])} className="btn btn-primary px-3 py-[5px] text-[12px]">
<ActIcon size={12} /> {act[1]}
          </button>
        </div>
      )}
      {/* Time left: frozen while hovered, then runs out from where it stopped. */}
      <motion.div
        key={held ? "held" : `run-${left.current}`}
        style={{ background: kind.color }}
        className="absolute bottom-0 left-0 h-[2px] opacity-60"
        initial={{ width: `${(100 * left.current) / total}%` }}
        animate={{ width: held ? `${(100 * left.current) / total}%` : "0%" }}
        transition={{ duration: held ? 0 : left.current / 1000, ease: "linear" }}
      />
    </motion.div>
  );
}

// D37: "remember my face". A live, mirrored preview with an oval to line up in,
// the face box green when the frame is good, the instruction in words (also
// spoken), three steps, and what is kept. Screen capture is off meanwhile.
const ENROL_STEPS = ["Look straight", "One side", "Other side"];
const EYE_STEPS = ["Camera", "Screen", "Keyboard", "Speak", "Quiet"];   // D40: eye calibration

function EnrolPanel({ e }) {
  const good = e.done ? !e.failed : e.ok;
  const eyes = e.kind === "eyes";                // D40: the same panel calibrates your eyes
  return (
    <div className="pointer-events-none absolute inset-x-0 top-14 z-[120] flex justify-center">
      <motion.div
        initial={{ opacity: 0, y: -10, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: -10, scale: 0.97 }} transition={{ type: "spring", stiffness: 420, damping: 34 }}
        className={`pointer-events-auto w-[380px] rounded-2xl p-4 ${surface}`}
      >
        <div className="flex items-center gap-2 text-[13px] font-medium text-neutral-100">
          {eyes ? <Eye size={15} className="text-sky-300" /> : <ScanFace size={15} className="text-sky-300" />}
          {eyes ? "Eye calibration" : "Remember my face"}
          {!e.done && (
            <button onClick={() => bridge?.api("ask", { q: "cancel" })} aria-label="Cancel"
              className="ml-auto rounded-md p-1 text-neutral-500 hover:bg-white/10 hover:text-neutral-200"><X size={14} /></button>
          )}
        </div>
        {!e.done ? (
          <>
            <div className="relative mt-3 aspect-[4/3] overflow-hidden rounded-xl bg-black">
              {e.preview && <img src={e.preview} className="h-full w-full object-cover" draggable={false} />}
              <div className="absolute inset-0 grid place-items-center">
                <motion.div animate={{ borderColor: good ? "rgb(52 211 153)" : "rgba(255,255,255,0.45)" }}
                  className="h-[72%] w-[46%] rounded-[50%] border-2 shadow-[0_0_0_999px_rgba(0,0,0,0.35)]" />
              </div>
              {e.box && (
                <motion.div className={`absolute rounded-lg border-2 ${good ? "border-emerald-400" : "border-amber-300"}`}
                  animate={{ left: `${e.box[0] * 100}%`, top: `${e.box[1] * 100}%`, width: `${e.box[2] * 100}%`, height: `${e.box[3] * 100}%` }}
                  transition={{ type: "spring", stiffness: 600, damping: 40 }} />
              )}
              <div className="absolute inset-x-0 bottom-0 h-1 bg-white/10">
                <motion.div className="h-full bg-emerald-400" animate={{ width: `${Math.round((e.progress || 0) * 100)}%` }} />
              </div>
            </div>
            <div className="mt-3 flex gap-1.5">
              {(eyes ? EYE_STEPS : ENROL_STEPS).map((label, i) => (
                <span key={label} className={`flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px]
                  ${i < e.step ? "bg-emerald-400/15 text-emerald-200" : i === e.step ? "bg-white/10 text-neutral-100" : "text-neutral-500"}`}>
                  {i < e.step ? <Check size={10} /> : <span className="tabular-nums">{i + 1}</span>} {label}
                </span>
              ))}
            </div>
            <AnimatePresence mode="wait" initial={false}>
              <motion.p key={e.say} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.15 }}
                className={`mt-2.5 text-[15px] font-medium ${good ? "text-emerald-200" : "text-neutral-50"}`}>{e.say}</motion.p>
            </AnimatePresence>
          </>
        ) : (
          <motion.div initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} className="py-6 text-center">
            <div className={`mx-auto grid size-12 place-items-center rounded-full ${e.failed ? "bg-amber-400/15 text-amber-200" : "bg-emerald-400/15 text-emerald-200"}`}>
              {e.failed ? <X size={22} /> : <Check size={22} />}
            </div>
            <p className="mt-3 text-[14px] text-neutral-100">{e.say}</p>
            {e.failed && (
              <button onClick={() => bridge?.api("ask", { q: eyes ? "eye calibration" : "remember my face" })}
                className="mt-3 rounded-lg bg-white/10 px-3 py-1.5 text-[13px] text-neutral-100 hover:bg-white/15">Try again</button>
            )}
          </motion.div>
        )}
        <p className="mt-3 flex items-start gap-1.5 text-[11px] leading-snug text-neutral-500">
          <ShieldCheck size={12} className="mt-px shrink-0" />
          {eyes ? <>Numbers only: where you look and how much your lips move, so you can ask without
            &ldquo;Jimmy&rdquo;. No photo is kept. Say &ldquo;eye calibration&rdquo; to redo it.</>
            : <>Only your face, as an encrypted template on this PC, used only for the privacy curtain. No photo is kept.
            Say &ldquo;forget my face&rdquo; any time.</>}
        </p>
      </motion.div>
    </div>
  );
}

export default function App() {
  const [state, setState] = useState({ paused: false, paused_until: 0, focus: null });
  const [cards, setCards] = useState([]);
  const [answer, setAnswer] = useState(null);
  const [mood, setMood] = useState(null);      // "listening" | "thinking" | "answering" | null
  const [prompt, setPrompt] = useState(null);  // what the pill says while listening (D28)
  const [openIndex, setOpenIndex] = useState(null);
  const [typing, setTyping] = useState(false);
  const [flash, setFlash] = useState(null);    // D31: a moment of feedback in the pill
  const [model, setModel] = useState(null);    // D96: who is being asked right now
  const [question, setQuestion] = useState(null);   // D96: Jimmy's question, on the pill: {id, text, yes}
  const questionTimer = useRef(null);
  // D96: panels open on the side the mouse isn't on, and stay there while they're open.
  const [side, setSide] = useState("right");
  const mouseX = useRef(0);
  useEffect(() => {
    const at = (e) => { mouseX.current = e.clientX; };
    window.addEventListener("mousemove", at, { passive: true });
    return () => { window.removeEventListener("mousemove", at); };
  }, []);
  const [recent, setRecent] = useState([]);    // this session's typed questions; never saved
  const [presence, setPresence] = useState({ state: "off", curtain: false });   // D34
  const [curtainMedia, setCurtainMedia] = useState(null);
  const [curtainWeather, setCurtainWeather] = useState(null);
  const curtainAudioRef = useRef({ active: false });      // no `at`: the meter hasn't spoken yet
  const [quiet, setQuiet] = useState("");      // 1.0.10: why Jimmy keeps out of the way (a game in front)
  const quietRef = useRef("");
  useEffect(() => { return watchPointer(bridge); }, []);
  // a game took the screen: never catch its mouse (it moves over the pill's place unseen)
  useEffect(() => { document.body.dataset.quiet = quiet || ""; }, [quiet]);
  const [enrol, setEnrol] = useState(null);                                    // D37
  const [steps, setSteps] = useState(null);                                    // D57: a plan, live
  const stepsTimer = useRef(null);
  // D65: answer text arrives a few characters at a time (20-60 events a second); re-rendering
  // the answer, its evidence and markdown for each one made the overlay lag. Batched per ~60 ms.
  const pend = useRef({ id: null, text: "", t: 0 });
  const flushDelta = () => {
    const p = pend.current;
    clearTimeout(p.t);
    p.t = 0;
    if (!p.text) return;
    const { id, text } = p;
    p.text = "";
    setAnswer((a) => (a && a.id === id ? { ...a, status: "answering", text: a.text + text } : a));
  };
  const [cursor, setCursor] = useState(null);                                  // D41: Jimmy's own pointer
  const cursorTimer = useRef(null);
  const cursorN = useRef(0);
  const cursorAt = useRef(null);               // D78: where the pointer last was, across hides
  const enrolTimer = useRef(null);
  const hideTimer = useRef(null);
  const flashTimer = useRef(null);
  const flashN = useRef(0);
  const prev = useRef(null);
  const waiting = useRef(0);                   // a typed question sent, no answer_start yet
  const live = useRef({});                     // latest state, for event handlers set up once
  live.current = { answer, openIndex, cards };

  // D33: "next", "scroll down", "close" by voice, on what's showing here.
  const onUi = (ev) => {
    const { answer: a, openIndex: oi, cards: cs } = live.current;
    const n = a?.evidence?.length || 0;
    if (ev.action === "scroll") {
      // D35: in the first real session "scroll down" did nothing: the panel had nothing
      // to scroll. Jimmy's panel if it can move; otherwise the window you're on.
      const down = ev.dir === "down";
      const room = [...document.querySelectorAll("[data-scroll]")].filter((el) =>
        down ? el.scrollTop + el.clientHeight < el.scrollHeight - 4 : el.scrollTop > 4);
      if (oi == null && room.length) {
        room.forEach((el) => el.scrollBy({ top: (down ? 1 : -1) * el.clientHeight * 0.7, behavior: "smooth" }));
      } else bridge?.api("scroll_window", { dir: ev.dir });
    } else if (ev.action === "step" && n) setOpenIndex(oi == null ? 0 : Math.max(0, Math.min(n - 1, oi + ev.by)));
    else if (ev.action === "edge" && n) setOpenIndex(ev.to === "first" ? 0 : n - 1);
    else if (ev.action === "zoom" && n) setOpenIndex(oi ?? 0);
    else if (ev.action === "unzoom") setOpenIndex(null);
    else if (ev.action === "close") {
      if (oi != null) setOpenIndex(null);
      else if (a) closeAnswer();
      else if (cs.length) drop(cs[0].id);
    }
  };

  const say = (text, icon, by) => {
    clearTimeout(flashTimer.current);
    setFlash({ id: ++flashN.current, text, icon, model: by });
    flashTimer.current = setTimeout(() => setFlash(null), reading(text, 2200, 7000));
  };
  const pickSide = () => {
    const { answer: a, cards: cs } = live.current;
    if (!a && !cs.length) setSide(mouseX.current > window.innerWidth / 2 ? "left" : "right");
  };
  const unthink = () => setMood((m) => (m === "thinking" ? null : m));

  const closeAnswer = () => {
    clearTimeout(hideTimer.current);
    setAnswer(null);
    bridge?.api("stop-voice");
  };

  const ask = (q) => {
    setMood("thinking");                       // react now; the answer follows
    waiting.current = Date.now();
    setTimeout(() => { if (waiting.current && Date.now() - waiting.current >= 4000) { waiting.current = 0; unthink(); } }, 4000);
    if (!/^(yes|no)$/i.test(q)) setRecent((r) => [q, ...r.filter((x) => x.toLowerCase() !== q.toLowerCase())].slice(0, 3));
    bridge?.api("ask", { q });
  };

  useEffect(() => {
    return bridge?.onEvent((ev) => {
      if (ev.type !== "answer_delta" && pend.current.text) flushDelta();   // keep the order
      if (ev.type === "state") {
        const p = prev.current;
        if (p && (p.paused !== ev.paused || (ev.paused && Math.abs(p.paused_until - ev.paused_until) > 30_000))) say(ev.paused ? `Paused ${pausedFor(ev.paused_until, (t) => `for ${t}`)}` : "Capturing again", ev.paused ? "pause" : "resume");
        else if (p && (p.focus?.text || null) !== (ev.focus?.text || null)) say(ev.focus ? `Focus: ${ev.focus.text}` : "Focus cleared", "focus");
        prev.current = ev;
        setState(ev);
      }
      if (ev.type === "toast") {
        waiting.current = 0;
        unthink();
        if (ev.icon !== "thinking") setQuestion(null);
        say(ev.text, ev.icon, ev.model);
      }
      if (ev.type === "model") setModel({ name: ev.name, by: ev.by });
      if (ev.type === "confirm") {
        waiting.current = 0;
        setMood(null);
        setFlash(null);
        clearTimeout(questionTimer.current);
        setQuestion({ id: ++flashN.current, text: ev.text, yes: !!ev.yes });
        questionTimer.current = setTimeout(() => setQuestion(null), ev.yes ? 30_000 : 45_000);
      }
      if (["thinking", "answer_start", "answer_close", "close_all"].includes(ev.type)) { setQuestion(null); if (ev.type === "thinking") setModel(null); }
      if (ev.type === "ui") onUi(ev);
      if (ev.type === "copy") say(ev.label || "Copied", "copy");
      if (ev.type === "close_all") { setOpenIndex(null); closeAnswer(); setCards([]); }   // "Jimmy, close your UI"
      if (ev.type === "presence") setPresence(ev);
      if (ev.type === "curtain_audio") curtainAudioRef.current = { ...ev, at: performance.now() };
      if (ev.type === "curtain_media") setCurtainMedia(ev.media || null);
      if (ev.type === "curtain_weather") setCurtainWeather(ev.weather || null);
      if (ev.type === "cursor") {
        clearTimeout(cursorTimer.current);
        if (ev.hide) setCursor(null);
        else if (ev.press) {
          setCursor((c) => (c ? { ...c, pressed: (c.pressed || 0) + 1, typing: null } : c));
          cursorTimer.current = setTimeout(() => setCursor(null), 4000);   // D78: stays for the next step of a task
        } else if (ev.typing) {
          setCursor((c) => (c ? { ...c, typing: ev.typing, typeMs: ev.ms } : c));
          cursorTimer.current = setTimeout(() => setCursor(null), 4000 + (ev.ms || 0));
        } else if (ev.box) {
          setCursor({ id: ++cursorN.current, box: ev.box, label: ev.label || "", action: ev.action, ms: ev.ms, at: cursorAt });
          cursorTimer.current = setTimeout(() => setCursor(null), 30_000);    // the offer's wait (OFFER_WAIT_S)
        }
      }
      // D41: you spoke while Jimmy could take it without its name: listening now,
      // then what it heard, or why it didn't take it.
      if (ev.type === "voice") window.dispatchEvent(new Event("jimmy-voice"));   // the pill's own sign (D87)
      if (ev.type === "hearing") {
        setMood((m) => (m === "thinking" || m === "answering" ? m : "listening"));
        setPrompt("listening…");
        setTimeout(() => setMood((m) => (m === "listening" ? null : m)), 8000);
      }
      if (ev.type === "heard") {
        if (ev.via) say(`\u201c${ev.text}\u201d`, "heard");
        else {
          setMood((m) => (m === "listening" ? null : m));
          // D45: on a call the way out is named too ("I'm not on a call").
          say(`Not taken: ${ev.skip}. ${ev.hint ? ev.hint[0].toUpperCase() + ev.hint.slice(1) : "Say \u201cJimmy\u201d first"}`, "skip");
        }
      }
      if (ev.type === "thinking") { setMood("thinking"); setPrompt(null); }   // D38: react at once
      if (ev.type === "enrol") {
        clearTimeout(enrolTimer.current);
        setEnrol((cur) => ({ ...cur, kind: undefined, ...ev }));   // eye calibration events carry kind "eyes"
        if (ev.done) enrolTimer.current = setTimeout(() => setEnrol(null), ev.failed ? 8000 : 3500);
      }
      if (ev.type === "state" && "curtain" in ev) setPresence((p) => ({ ...p, curtain: ev.curtain, state: ev.presence }));
      if (ev.type === "answer_close") closeAnswer();
      if (ev.type === "vitals" && (ev.quiet || "") !== quietRef.current) { quietRef.current = ev.quiet || ""; setQuiet(quietRef.current); }
      // 1.0.10: in a game, only what you asked to be told (reminders, deadlines) interrupts
      if (ev.type === "card" && (!quietRef.current || ["REMIND", "DEADLINE"].includes(ev.kind))) {
        pickSide();
        setCards((cs) => [ev, ...cs.filter((c) => c.id !== ev.id)].slice(0, MAX_CARDS));
      }
      if (ev.type === "focus-ask") setTyping(true);
      if (ev.type === "listening") {
        setMood("listening");
        setPrompt(ev.prompt || null);
        setTimeout(() => setMood((m) => (m === "listening" ? null : m)), ev.ms || (ev.prompt ? 20000 : 9000));
      }
      if (ev.type === "open_evidence") { waiting.current = 0; unthink(); setOpenIndex(ev.index); }
      if (ev.type === "close_evidence") setOpenIndex(null);
      if (ev.type === "answer_start") {
        waiting.current = 0;
        clearTimeout(hideTimer.current);
        pickSide();
        setMood("thinking");
        setOpenIndex(null);
        setAnswer({ id: ev.id, question: ev.question, source: ev.source, mode: ev.mode || "recall",
                    history: ev.history || [], status: "searching", evidence: [], text: "" });
      }
      const same = (fn) => setAnswer((a) => (a && a.id === ev.id ? fn(a) : a));
      if (ev.type === "answer_evidence") {
        setMood((m) => (m === "thinking" ? "answering" : m));
        same((a) => ({ ...a, status: "answering", mode: ev.mode || a.mode, evidence: ev.evidence,
                       terms: ev.terms, days: ev.days, window: ev.window, stats: ev.stats,
                       event: ev.event ?? a.event }));
      }
      if (ev.type === "answer_delta") {
        if (pend.current.id !== ev.id) flushDelta();
        pend.current.id = ev.id;
        pend.current.text += ev.text;
        if (!pend.current.t) pend.current.t = setTimeout(flushDelta, 60);
      }
      if (ev.type === "answer_ui") same((a) => ({ ...a, ui: ev.ui }));                       // D56
      if (ev.type === "steps") {                                                            // D57
        clearTimeout(stepsTimer.current);
        setSteps(ev.ui);
        if (!["running", "proposed"].includes(ev.ui?.data?.state)) stepsTimer.current = setTimeout(() => setSteps(null), 6000);
      }
      if (ev.type === "answer_end" || ev.type === "answer_error") {
        if (!ev.awaiting) setMood(null);   // a question back keeps the pill listening
        same((a) => ({ ...a, status: ev.type === "answer_end" ? "done" : "error", error: ev.error, model: ev.model }));
        clearTimeout(hideTimer.current);
        hideTimer.current = setTimeout(() => setAnswer(null), ev.awaiting ? 45_000 : reading(ev.text, 8000, 25_000));
      }
    });
  }, []);

  // 2.2.5: the first time a piece appears, Windows loads its fonts and the graphics card compiles the
  // curtain's dots: 40-110 ms, right in the middle of its opening animation. Drawn once, unseen, a
  // moment after the start instead.
  const [warm, setWarm] = useState(false);
  useEffect(() => {
    const on = setTimeout(() => setWarm(true), 700), off = setTimeout(() => setWarm(false), 1700);
    return () => { clearTimeout(on); clearTimeout(off); };
  }, []);

  function drop(id) { setCards((cs) => cs.filter((c) => c.id !== id)); }
  const watched = presence.state === "watched" && !presence.curtain;   // someone else is looking
  const away = presence.curtain || presence.state === "away";
  const curtainWhy = presence.manual ? "Ctrl+Alt+L, or say \u201cJimmy, lift the curtain\u201d"
    : presence.state === "watched" ? "Someone else is looking at a private page"
    : presence.state === "stranger" ? "Someone else is at the screen"
    : presence.why === "checking it's you" ? "Checking it's you\u2026"
    : "Move the mouse, or say \u201cJimmy\u201d";

  return (
    <>
      <AnimatePresence>
        {presence.curtain && (
          <Curtain key="curtain" why={curtainWhy} busy={presence.why === "checking it's you"}
            audioRef={curtainAudioRef} media={curtainMedia} weather={curtainWeather} />
        )}
      </AnimatePresence>
      {warm && !presence.curtain && (
        <div aria-hidden inert className="pointer-events-none absolute inset-0 opacity-[0.002]">
          <Curtain why={curtainWhy} audioRef={curtainAudioRef} weather={curtainWeather}
            media={{ title: "Jimmy", artist: "Jimmy", app: "Spotify", is_spotify: true, status: "playing", duration_s: 60 }} />
          <Dock surface={surface} onClose={() => {}} />
          <span className="text-[12px] font-medium">Jimmy</span> <Shine text="Thinking…" />
          <PillButton label="">Timeline Insights Map <Target size={12} /></PillButton>
        </div>
      )}
      <AnimatePresence>{cursor && !presence.curtain && <VirtualCursor key="cursor" c={cursor} />}</AnimatePresence>
      <AnimatePresence>{enrol && !presence.curtain && <EnrolPanel key="enrol" e={enrol} />}</AnimatePresence>
      <div className="relative z-[110]">
        <Pill quiet={quiet} state={state} mood={mood} prompt={prompt} typing={typing} setTyping={setTyping}
          flash={flash} model={model} question={question} recent={recent} onAsk={ask} answerOpen={!!answer} enrolOpen={!!enrol} watched={watched} curtain={presence.curtain}
          contact={!!presence.contact} onReply={(word) => { setQuestion(null); ask(word); }} />
      </div>
      {!watched && !presence.curtain && <>
      <div
        onMouseEnter={() => clearTimeout(hideTimer.current)}
        onMouseLeave={() => { if (answer?.status === "done") hideTimer.current = setTimeout(() => setAnswer(null), 6000); }}
      >
        <Guard resetKey={answer?.id}>
          <AnimatePresence>{answer && <Answer key={answer.id} answer={answer} onClose={closeAnswer} side={side}
            openIndex={openIndex} setOpenIndex={setOpenIndex}
            onCopied={() => say("Copied", "copy")} />}</AnimatePresence>
        </Guard>
      </div>
      {!answer && (
        <Guard resetKey={cards[0]?.id}>
        <div className={`pointer-events-none absolute top-12 flex flex-col gap-2.5 ${side === "left" ? "left-4 items-start" : "right-4 items-end"}`}>
          <StepsFloat ui={steps} />
          <AnimatePresence initial={false}>
            {cards.map((c) => (
              <Card
                key={c.id}
                card={c}
                away={away}
                onGone={() => drop(c.id)}
                onDismiss={() => { drop(c.id); bridge?.api("dismiss", { id: c.id }); }}
              />
            ))}
          </AnimatePresence>
        </div>
        </Guard>
      )}
      </>}
    </>
  );
}
