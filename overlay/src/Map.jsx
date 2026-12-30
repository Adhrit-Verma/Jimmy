import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowDownUp, BedDouble, Bike, Bus, Car, CloudSun, CornerUpLeft, CornerUpRight, ExternalLink, Flag, Footprints, Home, Loader2, MapPin, Minus, Navigation,
  Plane, Plus, RotateCw, Route as RouteIcon, Search, Trash2, TrafficCone, TrainFront, Utensils, ArrowUp, X,
} from "lucide-react";
import MapCanvas from "./MapCanvas.jsx";
import { ease } from "./Page.jsx";

// D92: the Map tab. The map fills it; what Jimmy found lies on it in one panel: places, a way with
// its turns, or a trip day by day. Asking by voice lands here too (the "now" of ambient/atlas.py).
const bridge = window.jimmy;
const PANEL = 372;
const span = (m) => (m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}` : `${m} min`);
const MODES = [["car", Car, "By car"], ["bicycle", Bike, "By bicycle"], ["walk", Footprints, "On foot"]];
const asMode = (m) => (m === "bike" ? "bicycle" : m || "car");

function Field({ icon: Icon, ...rest }) {
  return (
    <label className="flex items-center gap-2.5 rounded-xl bg-black/35 px-3 py-2 transition duration-150 focus-within:bg-black/50 focus-within:ring-1 focus-within:ring-sky-400/50">
      <Icon size={14} className="shrink-0 text-neutral-500" />
      <input {...rest} className="w-full min-w-0 bg-transparent text-[13px] text-neutral-100 outline-none placeholder:text-neutral-500 [color-scheme:dark]" />
    </label>
  );
}

const turn = (t) => (t.startsWith("Arrive") ? Flag : /roundabout/.test(t) ? RotateCw : /left/.test(t) ? CornerUpLeft : /right/.test(t) ? CornerUpRight : ArrowUp);
const dist = (km) => (km < 1 ? `${Math.max(10, Math.round(km * 100) * 10)} m` : `${km < 10 ? km.toFixed(1) : Math.round(km)} km`);

function Places({ view, on, setOn, go }) {
  return (
    <ul className="px-2 pb-3">
      {view.places.map((p, i) => (
        <li key={i}>
          <button type="button" onClick={() => setOn(i)} aria-pressed={on === i}
            className={`flex w-full gap-3 rounded-xl px-3 py-2.5 text-left transition-colors duration-150 ${on === i ? "bg-white/[0.08]" : "hover:bg-white/[0.045]"}`}>
            <span className={`mt-0.5 grid size-5.5 shrink-0 place-items-center rounded-full text-[11px] font-semibold tabular-nums ${on === i ? "bg-white text-neutral-900" : "bg-sky-500/20 text-sky-200"}`}>{i + 1}</span>
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline gap-2"><span className="truncate text-[13.5px] font-medium text-neutral-100">{p.name}</span>
                <span className="ml-auto shrink-0 text-[12px] tabular-nums text-neutral-400">{dist(p.km)}</span></span>
              <span className="block truncate text-[12px] text-neutral-500">{[p.kind, p.label].filter(Boolean).join(" · ")}</span>
              {p.hours && <span className="block truncate text-[12px] text-neutral-500">{p.hours}</span>}
            </span>
          </button>
          {on === i && (
            <div className="flex flex-wrap gap-1.5 pb-2 pl-11 pt-1">
              <button type="button" className="btn btn-primary" onClick={() => go("directions", { to: `${p.lat},${p.lon}`, name: p.name })}><Navigation size={12} /> Directions</button>
              {p.site && <button type="button" className="btn" onClick={() => bridge?.openUrl(/^https?:/.test(p.site) ? p.site : `https://${p.site}`)}><ExternalLink size={12} /> Website</button>}
              {p.phone && <button type="button" className="btn" onClick={() => bridge?.copy(p.phone)} title="Copy the number">{p.phone.split(";")[0]}</button>}
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

// How much of the drive is standing still: the green part is the road, the rest the queues.
function Queues({ now }) {
  const share = Math.min(0.9, now.delay / now.min), tone = share > 0.3 ? "#fb7185" : share > 0.12 ? "#fbbf24" : "#34d399";
  return (
    <div className="mt-3">
      <div aria-hidden className="flex h-1.5 gap-0.5 overflow-hidden rounded-full">
        <motion.span className="rounded-full bg-emerald-400/80" initial={{ width: "100%" }} animate={{ width: `${100 - share * 100}%` }} transition={{ duration: 0.7, ease, delay: 0.15 }} />
        <span className="flex-1 rounded-full" style={{ background: tone }} />
      </div>
      <p className="mt-1.5 text-[12.5px] text-neutral-300">{now.delay >= 3 ? `${span(now.delay)} of it in queues now` : "The roads are clear now"}<span className="text-neutral-500"> · Traffic: TomTom</span></p>
    </div>
  );
}

function Way({ view, look }) {
  const r = view.route;
  return (
    <div className="px-5 pb-4">
      <p className="text-[26px] font-semibold leading-none tracking-tight text-neutral-50">{span((r.now || r).min)}</p>
      <p className="mt-1.5 text-[13px] text-neutral-400">{r.km} km{r.via ? ` by ${r.via.split(",")[0]}` : ""}{r.mode === "car" && !r.now ? ". Without traffic." : ""}</p>
      {r.now && <Queues now={r.now} />}
      <div className="mt-3 flex flex-wrap gap-1.5">
        <button type="button" className="btn" onClick={() => bridge?.openUrl(view.link)}><ExternalLink size={12} /> {r.mode === "car" && !r.now ? "Live traffic in Google Maps" : "Open in Google Maps"}</button>
        {r.mode === "car" && !r.now && <button type="button" className="btn btn-ghost" onClick={() => bridge?.openTimeline("settings", { page: "map" })}><TrafficCone size={12} /> Show it here</button>}
      </div>
      <ol className="mt-4">
        {r.steps.map((s, i) => {
          const Icon = turn(s.text);
          return (
            <li key={i} className="flex items-center gap-3 py-1.5 text-[13px] text-neutral-300">
              <Icon size={14} className="shrink-0 text-sky-300/80" /><span className="min-w-0 flex-1">{s.text}</span>
              {s.km > 0 && <span className="shrink-0 text-[12px] tabular-nums text-neutral-500">{dist(s.km)}</span>}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function Trip({ view, day, setDay, on, setOn, go }) {
  const d = view.days[day] || view.days[0];
  let n = 0;
  const book = (what, extra) => go("book", { what, to: view.town.name, date: view.days[0].date, until: view.days.at(-1).date, ...extra });
  return (
    <div className="pb-4">
      <div role="tablist" aria-label="Days" className="flex gap-1 overflow-x-auto px-4 pb-3 [scrollbar-width:none]">
        {view.days.map((x, i) => (
          <button key={x.date} role="tab" aria-selected={i === day} type="button" onClick={() => { setDay(i); setOn(null); }}
            className={`shrink-0 rounded-full px-3 py-1 text-[12.5px] transition-colors duration-150 ${i === day ? "bg-white/[0.13] text-white" : "text-neutral-400 hover:bg-white/[0.06]"}`}>{x.title}</button>
        ))}
      </div>
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 px-5 pb-2 text-[12.5px] text-neutral-400">
        {d.sky && <span className="flex items-center gap-1.5"><CloudSun size={13} className="text-amber-200/80" />{d.sky}</span>}
        {d.km > 0 && <span>{d.km} km, {span(d.min)} on the way</span>}
      </p>
      <ol className="px-2">
        {d.stops.map((s, i) => {
          if (s.break) return <li key={i} className="flex gap-3 px-3 py-2 text-[12.5px] text-neutral-500"><span className="w-10 shrink-0 tabular-nums">{s.at}</span><Utensils size={13} className="mt-0.5" />{s.break}</li>;
          n += 1;
          const k = n;
          return (
            <li key={i}>
              <button type="button" onClick={() => setOn(k - 1)} aria-pressed={on === k - 1}
                className={`flex w-full gap-3 rounded-xl px-3 py-2.5 text-left transition-colors duration-150 ${on === k - 1 ? "bg-white/[0.08]" : "hover:bg-white/[0.045]"}`}>
                <span className="w-10 shrink-0 pt-px text-[12.5px] tabular-nums text-neutral-400">{s.at}</span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2"><span className="grid size-4.5 shrink-0 place-items-center rounded-full bg-sky-500/25 text-[10.5px] font-semibold text-sky-100">{k}</span>
                    <span className="truncate text-[13.5px] font-medium text-neutral-100">{s.name}</span></span>
                  <span className="mt-0.5 block truncate text-[12px] text-neutral-500">{[s.kind, `until ${s.until}`, s.leg].filter(Boolean).join(" · ")}</span>
                  {on === k - 1 && s.hours && <span className="block text-[12px] text-neutral-400">Open {s.hours}</span>}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
      <div className="mt-3 flex flex-wrap gap-1.5 px-5">
        <button type="button" className="btn btn-primary" onClick={() => bridge?.openUrl(d.link)}><Navigation size={12} /> This day in Google Maps</button>
        <button type="button" className="btn" onClick={() => book("hotel")}><BedDouble size={12} /> Hotels</button>
        <button type="button" className="btn" onClick={() => book("flight", { until: "" })}><Plane size={12} /> Flights</button>
        <button type="button" className="btn" onClick={() => book("bus")}><Bus size={12} /> Buses</button>
        <button type="button" className="btn" onClick={() => book("train")}><TrainFront size={12} /> Trains</button>
      </div>
      <p className="mt-2 px-5 text-[11.5px] leading-relaxed text-neutral-500">{view.traffic ? "Driving times include the usual traffic at that hour (TomTom)." : "Driving times are without traffic."} The booking pages open filled in; you choose and pay there.</p>
    </div>
  );
}

const KINDS = [["find", Search, "Places"], ["way", RouteIcon, "Directions"], ["trip", MapPin, "Plan a trip"]];

export default function Atlas() {
  const map = useRef(null);
  const [form, setForm] = useState("find");
  const [f, setF] = useState({ query: "", near: "", from: "", to: "", by: "car", where: "", days: 2, likes: "", start: "" });
  const [view, setView] = useState(null);
  const [saved, setSaved] = useState({ home: null, own: {}, trips: [] });
  const [day, setDay] = useState(0);
  const [on, setOn] = useState(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");                           // an error, or what a booking said
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));

  const show = useCallback((v) => { setView(v); setDay(0); setOn(null); setNote(""); }, []);
  const load = useCallback(() => bridge?.get("map").then((r) => {
    if (!r) return;
    setSaved({ home: r.home, own: r.own || {}, trips: r.trips || [] });
    if (r.now) { show(r.now); setForm({ places: "find", route: "way", trip: "trip" }[r.now.kind] || "find"); }
  }), [show]);
  useEffect(() => {
    load();
    return bridge?.onEvent((ev) => { if (ev.type === "goto" && ev.view === "map") load(); });   // asked by voice while open
  }, [load]);

  const go = async (tool, args) => {
    setBusy(true); setNote("");
    const r = await bridge?.get("map_do", { tool, ...args });
    setBusy(false);
    if (!r || r.error) return setNote(r?.error || "Jimmy isn't running.");
    if (r.view) {
      show(args.name && r.view.kind === "route" ? { ...r.view, title: r.view.title.replace(args.to, args.name), to: { ...r.view.to, name: args.name } } : r.view);
      if (r.view.kind === "route") setForm("way");
      if (r.view.kind === "trip") setSaved((s) => ({ ...s, trips: [r.view, ...s.trips.filter((t) => t.id !== r.view.id)] }));
    } else setNote(r.said);
  };
  const submit = (e) => {
    e.preventDefault();
    if (form === "find" && f.query.trim()) go("find_place", { query: f.query, near: f.near });
    if (form === "way" && f.to.trim()) go("directions", { to: f.to, from: f.from, by: f.by });
    if (form === "trip" && f.where.trim()) go("plan_trip", { where: f.where, days: f.days, likes: f.likes, start: f.start });
  };
  const change = (b) => bridge?.api("settings_map", b).then((r) => r && setSaved({ home: r.home, own: r.own || {}, trips: r.trips || [] }));

  const { pins, line, frame } = useMemo(() => {
    if (!view) return { pins: [], line: null, frame: null };
    if (view.kind === "places") {
      const near = view.places.map((p, i) => ({ key: i, lon: p.lon, lat: p.lat, label: p.name, n: i + 1, tone: "place", on: on === i }));
      const me = view.origin && view.title !== "Home" ? [{ key: "me", lon: view.origin.lon, lat: view.origin.lat, label: view.origin.name, tone: "me" }] : [];
      return { pins: [...me, ...near], line: null, frame: [...me, ...near.filter((_, i) => view.places[i].km <= Math.max(5, view.places[0].km * 3))] };
    }
    if (view.kind === "route") return { line: view.route.line, frame: [view.from, ...view.route.line, view.to],
      pins: [{ key: "a", ...view.from, label: view.from.name, tone: "me" }, { key: "b", ...view.to, label: view.to.name, n: "", tone: "end" }] };
    const d = view.days[day] || view.days[0], stops = d.stops.filter((s) => s.lat);
    return { line: d.line, frame: [...stops, ...(d.line || [])], pins: stops.map((s, i) => ({ key: s.name, lon: s.lon, lat: s.lat, label: s.name, n: i + 1, tone: "stop", on: on === i })) };
  }, [view, day, on]);
  useEffect(() => { if (frame?.length) map.current?.fit(frame); }, [view, day]);             // a new thing on the map: show all of it
  useEffect(() => { const p = pins.find((x) => x.on); if (p) map.current?.look(p.lon, p.lat, 15); }, [on]);

  const title = view?.kind === "route" ? view.title : view?.title;
  return (
    <section className="relative min-w-0 flex-1 overflow-hidden" aria-label="Map">
      <MapCanvas ref={map} pins={pins} line={line} ends={view?.kind === "route"} inset={PANEL + 24} onPin={(p) => { const i = pins.filter((x) => x.tone !== "me").indexOf(p); if (i >= 0 && view.kind !== "route") setOn(i); }} />

      <div data-scroll="map" className="glass absolute bottom-3 left-3 top-3 flex flex-col overflow-y-auto rounded-2xl [scrollbar-width:thin]" style={{ width: PANEL, background: "#0d0d10" }}>
        <form onSubmit={submit} className="shrink-0 p-3">
          <div className="picks mb-2.5 w-full" role="radiogroup" aria-label="What to do">
            {KINDS.map(([k, Icon, label]) => (
              <button key={k} type="button" role="radio" aria-checked={form === k} onClick={() => { setForm(k); setNote(""); }} className="pick flex flex-1 items-center justify-center gap-1.5"><Icon size={13} />{label}</button>
            ))}
          </div>
          <div className="space-y-1.5">
            {form === "find" && <>
              <Field icon={Search} value={f.query} onChange={set("query")} placeholder="A place, or a kind: cafe, pharmacy, park" aria-label="What to look for" autoFocus />
              <Field icon={MapPin} value={f.near} onChange={set("near")} placeholder={saved.home ? `Near home (${saved.home.name})` : "Near: an area or city"} aria-label="Near" />
            </>}
            {form === "way" && <>
              <Field icon={Home} value={f.from} onChange={set("from")} placeholder={saved.home ? `From home (${saved.home.name})` : "From"} aria-label="From" />
              <Field icon={Flag} value={f.to} onChange={set("to")} placeholder="To" aria-label="To" autoFocus />
            </>}
            {form === "trip" && <>
              <Field icon={MapPin} value={f.where} onChange={set("where")} placeholder="A city or area" aria-label="Where" autoFocus />
              <Field icon={Search} value={f.likes} onChange={set("likes")} placeholder="Likes: history, nature, temples, beach" aria-label="What you like" />
            </>}
          </div>
          <div className="mt-2.5 flex items-center gap-1.5">
            {form === "way" && <>
              <div className="picks" role="radiogroup" aria-label="How">
                {MODES.map(([k, Icon, label]) => <button key={k} type="button" role="radio" aria-checked={f.by === k} aria-label={label} title={label} onClick={() => setF((x) => ({ ...x, by: k }))} className="pick"><Icon size={14} /></button>)}
              </div>
              <button type="button" className="btn btn-ghost" title="Swap" aria-label="Swap from and to" onClick={() => setF((x) => ({ ...x, from: x.to, to: x.from }))}><ArrowDownUp size={13} /></button>
            </>}
            {form === "trip" && <>
              <span className="flex items-center gap-1 rounded-full bg-white/[0.06] p-0.5 text-[12.5px] text-neutral-200">
                <button type="button" aria-label="One day less" className="grid size-6 place-items-center rounded-full hover:bg-white/10" onClick={() => setF((x) => ({ ...x, days: Math.max(1, x.days - 1) }))}><Minus size={12} /></button>
                <span className="min-w-12 text-center tabular-nums">{f.days} day{f.days > 1 ? "s" : ""}</span>
                <button type="button" aria-label="One day more" className="grid size-6 place-items-center rounded-full hover:bg-white/10" onClick={() => setF((x) => ({ ...x, days: Math.min(7, x.days + 1) }))}><Plus size={12} /></button>
              </span>
              <input type="date" value={f.start} onChange={set("start")} aria-label="First day" className="rounded-full bg-white/[0.06] px-3 py-1 text-[12.5px] text-neutral-200 outline-none [color-scheme:dark] focus:ring-1 focus:ring-sky-400/50" />
            </>}
            <button type="submit" disabled={busy} className="btn btn-primary ml-auto px-4 py-1.5 text-[12.5px]">
              {busy ? <Loader2 size={13} className="animate-spin" /> : null}{form === "find" ? "Find" : form === "way" ? "Show the way" : "Plan it"}
            </button>
          </div>
          {note && <p role="status" className="mt-2.5 rounded-xl bg-white/[0.05] px-3 py-2 text-[12.5px] leading-relaxed text-neutral-300">{note}</p>}
        </form>

        <AnimatePresence mode="wait" initial={false}>
          <motion.div key={view ? `${view.kind}${view.id || view.title}` : "none"} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.18, ease }}>
            {view ? <>
              <div className="flex items-start gap-2 px-5 pb-2.5 pt-1.5">
                <h2 className="min-w-0 flex-1 text-[17px] font-semibold leading-snug tracking-tight text-neutral-50 first-letter:uppercase">{title}</h2>
                <button type="button" onClick={() => { setView(null); setNote(""); }} aria-label="Clear the map" title="Clear" className="-mr-2 rounded-full p-1.5 text-neutral-500 hover:bg-white/10 hover:text-neutral-100"><X size={14} /></button>
              </div>
              {view.kind === "places" ? <Places view={view} on={on} setOn={setOn} go={(t, a) => go(t, { ...a, by: f.by })} />
                : view.kind === "route" ? <Way view={view} /> : <Trip view={view} day={day} setDay={setDay} on={on} setOn={setOn} go={go} />}
            </> : (
              <div className="px-5 pb-4 pt-1">
                {saved.trips.length > 0 && <>
                  <h2 className="mb-1 text-[13px] font-medium text-neutral-300">Your trips</h2>
                  <ul className="-mx-2 mb-4">
                    {saved.trips.slice(0, 6).map((t) => (
                      <li key={t.id} className="group flex items-center rounded-xl transition-colors duration-150 hover:bg-white/[0.045]">
                        <button type="button" onClick={() => { show(t); setForm("trip"); }} className="min-w-0 flex-1 px-2 py-2 text-left">
                          <span className="block truncate text-[13.5px] text-neutral-100">{t.title}</span><span className="block text-[12px] text-neutral-500">{t.days[0].title}</span></button>
                        <button type="button" onClick={() => change({ drop: t.id })} aria-label={`Delete ${t.title}`} title="Delete" className="mr-1 rounded-full p-1.5 text-neutral-500 opacity-0 hover:bg-white/10 hover:text-neutral-100 focus-visible:opacity-100 group-hover:opacity-100"><Trash2 size={13} /></button>
                      </li>
                    ))}
                  </ul>
                </>}
                <p className="text-[12.5px] leading-relaxed text-neutral-400">Or just say it: &ldquo;Jimmy, how far is the airport&rdquo;, &ldquo;plan two days in Jaipur&rdquo;, &ldquo;find a pharmacy near me&rdquo;.</p>
                {saved.home ? (
                  <p className="mt-3 flex items-center gap-2 text-[12px] text-neutral-500"><Home size={12} /> Home: {saved.home.name}
                    <button type="button" className="underline decoration-white/20 underline-offset-2 hover:text-neutral-200" onClick={() => change({ forget_home: true })}>forget</button></p>
                ) : <p className="mt-3 text-[12px] leading-relaxed text-neutral-500">Say &ldquo;my home is &hellip;&rdquo; with your area and city, and distances start from there. It stays on this PC.</p>}
                {/* D96: "my office is …", "save this as the gym" */}
                {Object.entries(saved.own).filter(([name]) => name !== "home").map(([name, place]) => (
                  <p key={name} className="mt-1.5 flex items-center gap-2 text-[12px] text-neutral-500"><MapPin size={12} className="shrink-0" />
                    <span className="truncate" title={place}><span className="capitalize">{name}</span>: {place}</span>
                    <button type="button" className="underline decoration-white/20 underline-offset-2 hover:text-neutral-200" onClick={() => change({ forget: name })}>forget</button></p>
                ))}
              </div>
            )}
          </motion.div>
        </AnimatePresence>
      </div>

      <div className="absolute bottom-9 right-3 flex flex-col overflow-hidden rounded-full bg-[#0d0d10]/90 shadow-[0_8px_24px_-8px_rgba(0,0,0,0.7)]">
        <button type="button" aria-label="Closer" title="Closer" onClick={() => map.current?.zoom(1)} className="p-2 text-neutral-300 hover:bg-white/10"><Plus size={15} /></button>
        <button type="button" aria-label="Further" title="Further" onClick={() => map.current?.zoom(-1)} className="p-2 text-neutral-300 hover:bg-white/10"><Minus size={15} /></button>
      </div>
      <p className="absolute bottom-2 right-3 text-[10.5px] text-neutral-500">
        {[["OpenFreeMap", "https://openfreemap.org"], ["© OpenMapTiles", "https://www.openmaptiles.org/"], ["Data from OpenStreetMap", "https://www.openstreetmap.org/copyright"], ["Overture Maps", "https://docs.overturemaps.org/attribution/"]].map(([t, u], i) => (
          <button key={t} type="button" onClick={() => bridge?.openUrl(u)} className={`hover:text-neutral-200 ${i ? "ml-2" : ""}`}>{t}</button>
        ))}
      </p>
    </section>
  );
}
