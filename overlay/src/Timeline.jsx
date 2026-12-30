import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { BarChart3, Brain, ChevronLeft, ChevronRight, Globe, History, LifeBuoy, Map as MapIcon, Mic, ScanSearch, Search, Settings as Cog, X } from "lucide-react";
import Insights, { Axis, Ribbon, colorOf, dayRange, hm } from "./Insights.jsx";
import Atlas from "./Map.jsx";
import Memory from "./Memory.jsx";
import Settings from "./Settings.jsx";
import Help from "./Help.jsx";
import WhatsNew from "./WhatsNew.jsx";

// Stage 5: "what was that thing I saw on Tuesday". A day of blurred thumbnails
// on a scrub strip, the text each capture stored, speech nearby, and a search
// that understands meaning and times ("pricing page on Tuesday"). D31: the same
// window shows Insights (where the day went), and a day map to scrub by.
const bridge = window.jimmy;
const thumbCache = new Map();          // "path|width" -> data URL (images arrive via the main process)
const spring = { type: "spring", stiffness: 420, damping: 36 };

const niceDay = (d) =>
  new Date(`${d}T00:00`).toLocaleDateString([], { weekday: "long", day: "numeric", month: "short" });
const dayOf = (ts) => new Date(ts).toLocaleDateString("sv");   // YYYY-MM-DD in local time

// ponytail: a plain insertion-ordered Map trimmed to 400 entries. Full-size
// thumbs are ~200 KB of base64 each; the strip asks for 320 px ones (~15 KB).
function remember(key, data) {
  thumbCache.delete(key);
  thumbCache.set(key, data);
  if (thumbCache.size > 400) thumbCache.delete(thumbCache.keys().next().value);
}

// `w`: ask for a scaled-down copy. `lazyRef`: fetch only once it scrolls into view.
export function useThumb(path, w, lazyRef) {
  const key = path ? `${path}|${w || ""}` : null;
  const [src, setSrc] = useState(key ? thumbCache.get(key) : null);
  const [seen, setSeen] = useState(!lazyRef);
  useEffect(() => {
    if (seen || !lazyRef?.current) return;
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) { setSeen(true); io.disconnect(); }
    }, { rootMargin: "600px" });
    io.observe(lazyRef.current);
    return () => io.disconnect();
  }, [seen, lazyRef]);
  useEffect(() => {
    if (!key || !seen) return;
    if (thumbCache.has(key)) {
      setSrc(thumbCache.get(key));
      return;                                      // effects return nothing or a cleanup (D26)
    }
    let live = true;
    bridge?.get("thumb", w ? { path, w } : { path }).then((r) => {
      if (r?.data) remember(key, r.data);
      if (live) setSrc(r?.data || null);
    });
    return () => { live = false; };
  }, [key, seen]);
  return src;
}

export function Thumb({ path, className, w, lazy }) {
  const ref = useRef(null);
  const src = useThumb(path, w, lazy ? ref : null);
  return src
    ? <img ref={ref} src={src} className={`object-cover ${className}`} draggable={false} />
    : <div ref={ref} className={`animate-pulse bg-white/[0.04] ${className}`} />;
}

// One tile per minute that has captures, so a full day stays a short strip.
function Strip({ frames, selected, onSelect }) {
  const minutes = useMemo(() => {
    const out = [];
    for (const [i, f] of frames.entries()) {
      const key = Math.floor(f.ts / 60_000);
      if (!out.length || out[out.length - 1].key !== key) out.push({ key, first: i, frame: f });
    }
    return out;
  }, [frames]);
  const ref = useRef(null);
  const activeKey = frames[selected] ? Math.floor(frames[selected].ts / 60_000) : null;

  useEffect(() => {
    ref.current?.querySelector("[data-active=true]")?.scrollIntoView({ inline: "center", block: "nearest", behavior: "smooth" });
  }, [activeKey]);

  return (
    <div ref={ref} className="flex gap-2 overflow-x-auto px-5 pb-4 pt-3 [scrollbar-width:thin]">
      {minutes.map((m) => {
        const active = m.key === activeKey;
        return (
          <button key={m.key} data-active={active} onClick={() => onSelect(m.first)} className="group shrink-0 text-left">
            <Thumb
              path={m.frame.thumb_path} w={320} lazy
              className={`h-[68px] w-[120px] rounded-lg ring-1 transition ${active ? "ring-2 ring-emerald-400/80" : "ring-white/10 opacity-70 group-hover:opacity-100"}`}
            />
            <div className="mt-1 h-[3px] rounded-full" style={{ background: colorOf(m.frame.name), opacity: active ? 1 : 0.55 }} />
            <div className={`mt-0.5 text-[11px] tabular-nums ${active ? "text-neutral-200" : "text-neutral-500"}`}>{hm(m.frame.ts)}</div>
          </button>
        );
      })}
    </div>
  );
}

// D92: a line in the picture, lit: the rest steps back so the eye goes there.
function Spot({ box }) {
  if (!box) return null;
  const [x, y, w, h] = box.map((v) => v * 100);
  return (
    <motion.span key={box.join()} aria-hidden initial={{ opacity: 0, scale: 1.12 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.2, ease: [0.165, 0.84, 0.44, 1] }}
      className="pointer-events-none absolute rounded-md shadow-[0_0_0_2px_#38bdf8,0_0_0_7px_rgba(56,189,248,0.22),0_0_0_2000px_rgba(5,6,9,0.5)]"
      style={{ left: `${x}%`, top: `${y}%`, width: `${w}%`, height: `${h}%` }} />
  );
}

// `find`: the line Jimmy is pointing at ("Where I saw it" on a card, or a search result).
function Preview({ frame, find }) {
  const [detail, setDetail] = useState(null);
  const [boxes, setBoxes] = useState(null);               // where each line is in the picture; null: not looked yet
  const [on, setOn] = useState(null);
  const [all, setAll] = useState(false);
  const lines = useMemo(() => [...(find ? [find] : []), ...(detail?.lines || []).filter((l) => !find || !(l.includes(find) || find.includes(l)))], [detail, find]);
  useEffect(() => {
    let live = true;
    setDetail(null); setAll(false);
    if (frame) bridge?.get("frame", { id: frame.id }).then((d) => live && setDetail(d || { text: [] }));
    return () => { live = false; };
  }, [frame?.id]);
  useEffect(() => {
    let live = true;
    setBoxes(null); setOn(find ? 0 : null);
    if (!frame || !detail || !lines.length) return;
    const t = setTimeout(() => bridge?.get("find", { id: frame.id, text: lines.join("\n") }).then((r) => live && setBoxes(r?.boxes || [])), find ? 0 : 250);   // not while scrubbing
    return () => { live = false; clearTimeout(t); };
  }, [frame?.id, detail, lines]);
  if (!frame) return <div className="grid flex-1 place-items-center text-neutral-500">No captures here.</div>;

  const raw = (detail?.text || []).map((t) => t.text).join("\n");
  return (
    <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1.85fr)_minmax(0,1fr)] gap-6 px-5">
      <div className="flex min-h-0 flex-col">
        <div className="min-h-0 flex-1 [container-type:size]">
          <div className="relative aspect-video w-[min(100cqw,177.77cqh)] overflow-hidden rounded-xl bg-white/[0.03]">
            <Thumb path={frame.thumb_path} className="absolute inset-0 size-full" />
            <Spot box={on != null ? boxes?.[on] : null} />
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2.5 pt-2.5">
          <span className="text-[14px] font-medium tabular-nums text-neutral-100">{hm(frame.ts)}</span>
          <span className="flex items-center gap-1.5 text-[13px] text-neutral-400">
            <span className="size-2 rounded-full" style={{ background: colorOf(frame.name) }} />{frame.name}
          </span>
          {frame.url && (
            <button onClick={() => bridge?.openUrl(frame.url)} title={frame.url} className="btn"><Globe size={12} /> Open page</button>
          )}
          {frame.face_count > 0 && <span className="text-[12px] text-neutral-500">{frame.face_count === 1 ? "A face" : `${frame.face_count} faces`} blurred</span>}
        </div>
      </div>
      <div data-scroll="preview" className="min-h-0 overflow-y-auto overflow-x-hidden pb-2 pl-2.5 pr-3 [scrollbar-width:thin]">
        <h2 className="text-[18px] font-semibold leading-snug tracking-tight text-neutral-50 [overflow-wrap:anywhere]">{frame.title || frame.name}</h2>
        {!detail ? (
          <div className="mt-4 space-y-3">{[90, 70, 80].map((w) => <div key={w} className="h-3.5 animate-pulse rounded bg-white/[0.05]" style={{ width: `${w}%` }} />)}</div>
        ) : (
          <>
            <ul className="-mx-2.5 mt-3">
              {lines.map((l, i) => {
                const there = boxes?.[i];
                return (
                  <li key={i}>
                    <button type="button" disabled={!there && !(find && i === 0)} onClick={() => setOn((o) => (o === i ? null : i))} aria-pressed={on === i} title={there ? "Show it in the picture" : undefined}
                      className={`flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2 text-left text-[13.5px] leading-relaxed transition-colors duration-150 ${on === i ? "bg-sky-400/[0.12] text-neutral-50" : "text-neutral-300 enabled:hover:bg-white/[0.05]"}`}>
                      <ScanSearch size={14} className={`mt-1 shrink-0 ${on === i ? "text-sky-300" : there ? "text-neutral-500" : "opacity-0"}`} />
                      <span className="min-w-0 select-text [overflow-wrap:anywhere]">{l}
                        {find && i === 0 && boxes && !there && <span className="mt-0.5 block text-[12px] text-neutral-500">It was in this window, but scrolled away or too small to read in the picture.</span>}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
            {!lines.length && <p className="mt-3 text-[13.5px] leading-relaxed text-neutral-500">{raw ? "Only buttons and labels here, nothing to read." : "The same as the moment before."}</p>}
            {detail.speech?.length > 0 && (
              <section className="mt-5">
                <h3 className="mb-1.5 flex items-center gap-1.5 text-[12.5px] font-medium text-neutral-400"><Mic size={12} /> Heard around then</h3>
                {detail.speech.map((s) => (
                  <p key={s.ts_start} className="py-0.5 text-[13px] leading-relaxed text-neutral-300">
                    <span className="mr-2 tabular-nums text-neutral-500">{hm(s.ts_start)}</span>{s.text}
                  </p>
                ))}
              </section>
            )}
            {raw && (
              <div className="mt-4">
                <button type="button" className="btn btn-ghost -ml-2.5" aria-expanded={all} onClick={() => setAll((a) => !a)}>{all ? "Hide the raw text" : "Everything it read, as text"}</button>
                {all && <p className="mt-2 select-text whitespace-pre-line break-words rounded-xl bg-white/[0.03] p-3 text-[12px] leading-relaxed text-neutral-500 [overflow-wrap:anywhere]">{raw}</p>}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function Results({ data, onPick, onClose }) {
  return (
    <motion.aside
      initial={{ opacity: 0, x: -16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -16 }} transition={spring}
      className="flex w-[360px] shrink-0 flex-col bg-white/[0.025]"
    >
      <div className="flex items-center justify-between px-4 py-2.5 text-[11px] uppercase tracking-wider text-neutral-500">
        <span>{data.results.length} results{data.window ? ` · ${data.window}` : ""}</span>
        <button onClick={onClose} aria-label="Close results" className="rounded p-1 hover:bg-white/10"><X size={12} /></button>
      </div>
      <div data-scroll className="min-h-0 flex-1 overflow-y-auto px-2 pb-3 [scrollbar-width:thin]">
        {data.results.length === 0 && <p className="px-2 text-[13px] text-neutral-500">Nothing found. Try fewer words, or another day.</p>}
        {data.results.map((r, i) => (
          <motion.button key={r.ref} onClick={() => onPick(r)}
            initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring, delay: Math.min(i, 10) * 0.025 }}
            className="mb-1 w-full rounded-xl px-2.5 py-2 text-left transition-colors duration-150 hover:bg-white/[0.06]">
            <div className="flex items-center gap-2 text-[11px] text-neutral-500">
              <span className="tabular-nums">{new Date(r.ts).toLocaleDateString([], { weekday: "short" })} {hm(r.ts)}</span>
              <span className="truncate">{r.ref > 0 ? (r.app || "").replace(/\.exe$/i, "") : "heard"}</span>
              <span className="ml-auto rounded-full bg-white/[0.06] px-1.5 py-px">{r.via}</span>
            </div>
            <p className="mt-0.5 line-clamp-2 text-[13px] text-neutral-200">{r.text}</p>
          </motion.button>
        ))}
      </div>
    </motion.aside>
  );
}

// The day as coloured blocks, with the selected moment marked; pick an app to filter.
function DayBar({ ins, frame, filter, setFilter, onPick }) {
  if (!ins?.runs?.length) return null;
  const [lo, hi] = dayRange(ins);
  const chip = (app, label = app) => (
    <button key={app || "all"} onClick={() => setFilter(app)}
      className={`flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11.5px] transition
        ${filter === app ? "bg-white/15 text-neutral-100" : "text-neutral-400 hover:bg-white/[0.06] hover:text-neutral-200"}`}>
      {app && <span className="size-2 rounded-full" style={{ background: colorOf(app) }} />}{label}
    </button>
  );
  return (
    <div className="px-5 pt-3">
      <div className="mb-2 flex flex-wrap items-center gap-1">
        {chip(null, "All apps")}
        {ins.apps.slice(0, 7).map((a) => chip(a.app))}
      </div>
      <Ribbon runs={ins.runs} since={lo} until={hi} marker={frame?.ts} dim={filter} onPick={onPick} className="h-3.5" />
      <Axis since={lo} until={hi} />
    </div>
  );
}

function Tabs({ view, setView }) {
  return (
    <div className="flex rounded-full bg-white/[0.05] p-0.5 [-webkit-app-region:no-drag]">
      {[["timeline", History, "Timeline"], ["insights", BarChart3, "Insights"], ["map", MapIcon, "Map"], ["memory", Brain, "Memory"], ["settings", Cog, "Settings"],
        ["help", LifeBuoy, "Help"]].map(([v, Icon, label], i) => (
        <button key={v} onClick={() => setView(v)} title={`${label} (${i + 1})`}
          className={`relative flex items-center gap-1.5 rounded-full px-3 py-1 text-[12.5px] transition duration-150 ${view === v ? "text-neutral-50" : "text-neutral-400 hover:text-neutral-200"}`}>
          {view === v && <motion.span layoutId="tab" className="absolute inset-0 rounded-full bg-white/10" transition={spring} />}
          <Icon size={13} className="relative" /><span className="relative">{label}</span>
        </button>
      ))}
    </div>
  );
}

const startView = location.hash.startsWith("#insights") ? "insights" : location.hash.startsWith("#map") ? "map" : location.hash.startsWith("#memory") ? "memory"
  : location.hash.startsWith("#settings") ? "settings" : location.hash.startsWith("#help") ? "help" : "timeline";

// "chrome" -> "Chrome", whichever app on this day the words name; null if none.
function appIn(frames, words) {
  const w = (words || "").toLowerCase().trim();
  if (!w) return null;
  const names = [...new Set(frames.map((f) => f.name).filter(Boolean))];
  return names.find((n) => n.toLowerCase() === w) || names.find((n) => n.toLowerCase().includes(w) || w.includes(n.toLowerCase())) || null;
}

export default function Timeline() {
  const [view, setView] = useState(startView);
  const [news, setNews] = useState(null);
  const [page, setPage] = useState("");                             // a page of Settings to open on
  const [data, setData] = useState({ day: null, days: [], frames: [] });
  const [ins, setIns] = useState(null);
  const [insLoading, setInsLoading] = useState(false);
  const [selected, setSelected] = useState(0);
  const [filter, setFilter] = useState(null);
  const [find, setFind] = useState(null);                          // {ts, text}: the line to point at, in the moment it was seen
  const [query, setQuery] = useState("");
  const [results, setResults] = useState(null);
  const [busy, setBusy] = useState(false);
  const jumpTo = useRef(null);         // ts to select once a day has loaded
  const wantFilter = useRef(null);     // an app to filter to once a day has loaded
  const input = useRef(null);
  const latest = useRef({});           // current state, for handlers registered once
  const onUi = useRef(() => {});

  const shown = useMemo(() => (filter ? data.frames.filter((f) => f.name === filter) : data.frames),
                        [data.frames, filter]);
  const nearest = (frames, t) =>
    frames.reduce((best, f, k) => (Math.abs(f.ts - t) < Math.abs(frames[best].ts - t) ? k : best), 0);

  const load = useCallback((day) => {
    bridge?.get("timeline", day ? { day } : {}).then((d) => {
      if (!d) return;
      setData(d);
      setFilter(appIn(d.frames, wantFilter.current));
      wantFilter.current = null;
      setSelected(jumpTo.current != null && d.frames.length ? nearest(d.frames, jumpTo.current) : Math.max(0, d.frames.length - 1));
      jumpTo.current = null;
    });
  }, []);

  // Insights for the day on show: the Insights view, and the day bar above the strip.
  useEffect(() => {
    if (!data.day) return;
    let live = true;
    setInsLoading(true);
    bridge?.get("insights", { day: data.day }).then((r) => {
      if (!live) return;
      setIns(r);
      setInsLoading(false);
    });
    return () => { live = false; };
  }, [data.day]);

  const search = useCallback(async (q) => {
    if (!q.trim()) return setResults(null);
    setBusy(true);
    setResults(await bridge?.get("search", { q }));
    setBusy(false);
  }, []);

  // Deep links: #timeline?ts=…&q=…&filter=… on open, or a "goto" event when
  // already open ("Jimmy, show me yesterday at 3", "only Chrome", D33).
  const goto = useCallback((p, first = false) => {
    if (p.news) setNews(p.news);                                    // D86: "auto" after an update, else asked for
    if (p.page) { setPage(""); setTimeout(() => setPage(p.page), 0); }   // asked for again: open it again
    if (p.view) setView(p.view);
    if (p.q) { setQuery(p.q); search(p.q); }
    const loads = p.ts || p.day || first;
    if ("filter" in p) {
      if (loads) wantFilter.current = p.filter;
      else {
        const app = appIn(latest.current.frames || [], p.filter);
        const n = (app ? latest.current.frames.filter((f) => f.name === app) : latest.current.frames || []).length;
        setView("timeline");
        setFilter(app);
        setSelected(Math.max(0, n - 1));
      }
    }
    if (p.ts) setFind(p.find ? { ts: Number(p.ts), text: p.find } : null);
    if (p.ts) { jumpTo.current = Number(p.ts); load(dayOf(Number(p.ts))); }
    else if (p.day || first) load(p.day || null);
  }, [load, search]);
  useEffect(() => {
    goto(Object.fromEntries(new URLSearchParams(location.hash.split("?")[1] || "")), true);
    return bridge?.onEvent((ev) => {
      if (ev.type === "goto") goto(ev);
      if (ev.type === "ui") onUi.current(ev);
    });
  }, [goto]);

  const dayIdx = data.days.indexOf(data.day);
  const older = dayIdx >= 0 && dayIdx < data.days.length - 1 ? data.days[dayIdx + 1] : null;
  const newer = dayIdx > 0 ? data.days[dayIdx - 1] : null;

  useEffect(() => {
    const onKey = (e) => {
      if (news) return;                                              // the sheet has its own Esc
      if (["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName)) {
        if (e.key === "Escape") e.target.blur();
        return;
      }
      const n = shown.length;
      const step = e.shiftKey ? 10 : 1;
      if (e.key === "ArrowRight" && view === "timeline") setSelected((s) => Math.min(s + step, n - 1));
      else if (e.key === "ArrowLeft" && view === "timeline") setSelected((s) => Math.max(s - step, 0));
      else if (e.key === "Home") setSelected(0);
      else if (e.key === "End") setSelected(Math.max(0, n - 1));
      else if (e.key === "[" && older && (view === "timeline" || view === "insights")) load(older);
      else if (e.key === "]" && newer && (view === "timeline" || view === "insights")) load(newer);
      else if (/^[1-6]$/.test(e.key)) setView(["timeline", "insights", "map", "memory", "settings", "help"][e.key - 1]);
      else if (e.key === "/") { e.preventDefault(); if (!["timeline", "insights"].includes(view)) setView("timeline"); setTimeout(() => input.current?.focus(), 0); }
      else if (e.key === "Escape") bridge?.closeWindow();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shown.length, view, older, newer, load, news]);

  latest.current = { frames: data.frames };
  // D33: "next", "scroll down", "previous day", "close" by voice.
  onUi.current = (ev) => {
    const n = shown.length;
    if (ev.action === "scroll") {
      const box = document.querySelector(["insights", "map", "help", "memory", "settings"].includes(view) ? `[data-scroll=${view}]` : results ? "[data-scroll]" : null);
      if (box) box.scrollBy({ top: (ev.dir === "down" ? 1 : -1) * box.clientHeight * 0.7, behavior: "smooth" });
      else setSelected((s) => Math.max(0, Math.min(n - 1, s + (ev.dir === "down" ? 10 : -10))));
    } else if (ev.action === "step") {
      setView("timeline");
      setSelected((s) => Math.max(0, Math.min(n - 1, s + ev.by)));
    } else if (ev.action === "edge") {
      setView("timeline");
      setSelected(ev.to === "first" ? 0 : Math.max(0, n - 1));
    } else if (ev.action === "day") {
      if (ev.by > 0 && newer) load(newer);
      if (ev.by < 0 && older) load(older);
    } else if (ev.action === "close") bridge?.closeWindow();
  };

  const pick = (r) => {
    setView("timeline");
    jumpTo.current = r.ts;
    setFind(r.ref > 0 && r.text ? { ts: r.ts, text: r.text.replace(/\s+/g, " ").slice(0, 300) } : null);
    load(dayOf(r.ts));
  };
  const jump = (ts) => {                         // from the day map / day bar
    setView("timeline");
    if (dayOf(ts) !== data.day) { jumpTo.current = ts; load(dayOf(ts)); return; }
    setFilter(null);
    setSelected(nearest(data.frames, ts));
  };
  const frame = shown[selected] || shown[shown.length - 1];

  const closeNews = () => { setNews(null); if (news === "auto") bridge?.closeWindow(); };    // it opened only for this

  return (
    <div className="flex h-screen flex-col bg-[#0b0b0d] text-neutral-200">
      <AnimatePresence>
        {news && <WhatsNew key="news" onClose={closeNews} onGo={([v, page]) => { setNews(null); setPage(page); setView(v); }} />}
      </AnimatePresence>
      <header className="flex h-13 shrink-0 items-center gap-3 bg-white/[0.025] px-4 [-webkit-app-region:drag]">
        <span className="flex items-center gap-2 text-[13px]">
          <span className="size-2 rounded-full bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.8)]" />
          <span className="font-semibold text-neutral-100">Jimmy</span>
        </span>
        <Tabs view={view} setView={setView} />
        {(view === "timeline" || view === "insights") && (
        <div className="ml-2 flex items-center gap-1 [-webkit-app-region:no-drag]">
          <button disabled={!older} onClick={() => load(older)} title="Earlier day ( [ )"
            aria-label="Earlier day" className="rounded-md p-1 hover:bg-white/10 disabled:opacity-30"><ChevronLeft size={16} /></button>
          <AnimatePresence mode="wait" initial={false}>
            <motion.span key={data.day} initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 4 }}
              transition={{ duration: 0.12 }} className="min-w-40 text-center text-[13px] text-neutral-300">
              {data.day ? niceDay(data.day) : "…"}
            </motion.span>
          </AnimatePresence>
          <button disabled={!newer} onClick={() => load(newer)} title="Later day ( ] )"
            aria-label="Later day" className="rounded-md p-1 hover:bg-white/10 disabled:opacity-30"><ChevronRight size={16} /></button>
        </div>
        )}
        {view !== "timeline" && view !== "insights" ? <span className="flex-1" /> : (
        <form onSubmit={(e) => { e.preventDefault(); setView("timeline"); search(query); }}
          className="mx-auto flex w-full max-w-md items-center gap-2 rounded-full bg-white/[0.05] px-3.5 py-1.5 transition duration-150 hover:bg-white/[0.08] focus-within:bg-white/[0.08] focus-within:ring-1 focus-within:ring-sky-400/40 [-webkit-app-region:no-drag]">
          <Search size={14} className="text-neutral-500" />
          <input ref={input} value={query} onChange={(e) => setQuery(e.target.value)} autoFocus={startView === "timeline"}
            placeholder='Search timeline… e.g. "pricing page on Tuesday"'
            className="w-full bg-transparent text-[13px] text-neutral-100 outline-none placeholder:text-neutral-500" />
          {query && !busy && (
            <button type="button" onClick={() => { setQuery(""); setResults(null); input.current?.focus(); }}
              aria-label="Clear search" className="rounded-full p-0.5 text-neutral-400 hover:bg-white/10 hover:text-neutral-100">
              <X size={12} />
            </button>
          )}
          {busy ? <span className="size-3 animate-spin rounded-full border border-white/30 border-t-transparent" />
            : !query ? <kbd className="rounded bg-white/[0.06] px-1.5 text-[10.5px] text-neutral-500">/</kbd> : null}
        </form>
        )}
        <span className="whitespace-nowrap text-[12px] tabular-nums text-neutral-500">
          {view === "timeline" && shown.length ? `${Math.min(selected, shown.length - 1) + 1} / ${shown.length}` : ""}
        </span>
        <button onClick={() => bridge?.closeWindow()} aria-label="Close" title="Close (Esc)"
          className="rounded-md p-1.5 text-neutral-400 hover:bg-white/10 hover:text-neutral-100 [-webkit-app-region:no-drag]"><X size={15} /></button>
      </header>
      <div className="flex min-h-0 flex-1">
        <AnimatePresence>
          {results && (view === "timeline" || view === "insights") && <Results data={results} onPick={pick} onClose={() => setResults(null)} />}
        </AnimatePresence>
        {view === "help" ? <Help /> : view === "settings" ? <Settings key={page} open={page} onNews={() => setNews("asked")} /> : view === "map" ? <Atlas /> : view === "memory" ? <Memory /> : view === "insights" ? (
          <Insights data={ins} loading={insLoading} onJump={jump} onDay={(d) => load(d)} />
        ) : (
          <main className="flex min-w-0 flex-1 flex-col pt-4">
            <Preview frame={frame} find={frame && find && Math.abs(frame.ts - find.ts) < 90_000 && frame.ts === shown[nearest(shown, find.ts)]?.ts ? find.text : null} />
            <DayBar ins={ins} frame={frame} filter={filter} onPick={(ts) => setSelected(nearest(shown, ts))}
              setFilter={(app) => { setFilter(app); setSelected(Math.max(0, (app ? data.frames.filter((f) => f.name === app) : data.frames).length - 1)); }} />
            <Strip frames={shown} selected={selected} onSelect={setSelected} />
          </main>
        )}
      </div>
    </div>
  );
}
