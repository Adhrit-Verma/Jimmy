import { useEffect, useRef, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { ArrowRight, X } from "lucide-react";
import Logo from "./Logo.jsx";
import { ease } from "./Page.jsx";
import Stage, { SCENES } from "./NewsArt.jsx";
import NEWS from "./whatsnew.json";

// D86: what an update brought. Opens by itself once after each one, and from the version number.
// Every release adds its entry to whatsnew.json; a test refuses a version without one. An item's
// `art` (D93) is a small scene from NewsArt.jsx that plays while it's lit.
const KIND = { new: ["New", "#38bdf8"], better: ["Better", "#34d399"], fixed: ["Fixed", "#fbbf24"] };
const day = (d) => new Date(`${d}T00:00`).toLocaleDateString([], { day: "numeric", month: "long", year: "numeric" });

function Item({ kind, title, text, go, onGo, i = 0, on, onOn }) {
  const [label, color] = KIND[kind] || KIND.new;
  return (
    <motion.li onMouseEnter={onOn} onFocus={onOn} initial={onOn ? { opacity: 0, y: 10 } : false} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, ease, delay: 0.12 + i * 0.045 }}
      className={`relative -mx-3 flex gap-3.5 rounded-xl px-3 py-3 transition-colors duration-200 ${on ? "bg-white/[0.05]" : ""}`}>
      <span className="mt-[3px] w-11 shrink-0 text-[11px] font-medium" style={{ color }}>{label}</span>
      <div className="min-w-0 flex-1">
        {title && <div className="text-[13.5px] font-medium text-neutral-100">{title}</div>}
        <div className={`text-[13px] leading-relaxed ${title ? "text-neutral-400" : "text-neutral-300"}`}>{text}</div>
      </div>
      {go && <button type="button" onClick={() => onGo(go)} className="btn mt-0.5 h-fit shrink-0 px-3 py-1.5 text-[12.5px]">Show me <ArrowRight size={12} /></button>}
    </motion.li>
  );
}

export default function WhatsNew({ onClose, onGo }) {
  const [now, ...before] = NEWS;
  const box = useRef(null);
  const acts = now.items.map((it, i) => (SCENES[it.art] ? i : -1)).filter((i) => i >= 0);
  const [on, setOn] = useState(acts[0] ?? -1);
  const [held, setHeld] = useState(false);                        // the pointer picked one: the show waits
  const still = useReducedMotion();
  useEffect(() => { box.current?.focus(); }, []);
  useEffect(() => {
    if (held || still || acts.length < 2) return undefined;
    const t = setTimeout(() => setOn(acts[(acts.indexOf(on) + 1) % acts.length]), 4200);
    return () => clearTimeout(t);
  }, [on, held, still]);
  return (
    <motion.div className="absolute inset-0 z-50 flex items-center justify-center bg-black/60 p-6" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      transition={{ duration: 0.15 }} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <motion.section ref={box} role="dialog" aria-modal="true" aria-labelledby="news" tabIndex={-1}
        onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}
        initial={{ y: 14, scale: 0.985 }} animate={{ y: 0, scale: 1 }} exit={{ y: 8 }} transition={{ duration: 0.24, ease }}
        className="glass relative flex max-h-full w-[580px] flex-col overflow-hidden rounded-3xl outline-none">
        <div aria-hidden className="pointer-events-none absolute -left-16 -top-40 size-80 rounded-full bg-sky-400 opacity-[0.13] blur-3xl" />
        <header className="relative flex items-center gap-5 px-7 pb-4 pt-7">
          {!acts.length && <Logo size={64} mood="idle" glow={false} />}
          <div className="min-w-0 flex-1">
            <h1 id="news" className="hero !text-[23px]">{now.title}</h1>
            <p className="mt-1 text-[12.5px] text-neutral-500">Version {now.version}, {day(now.date)}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="self-start rounded-full p-1.5 text-neutral-400 hover:bg-white/10 hover:text-neutral-100"><X size={15} /></button>
        </header>
        {acts.length > 0 && <Stage art={now.items[on].art} still={still} />}
        <div className="relative min-h-0 flex-1 overflow-y-auto px-7 pb-3" data-scroll="news" onMouseLeave={() => setHeld(false)}>
          <ul>{now.items.map((it, i) => <Item key={i} {...it} i={i} onGo={onGo} on={on === i} onOn={() => { setHeld(true); if (acts.includes(i)) setOn(i); }} />)}</ul>
          <h2 className="label mb-1 mt-5">Earlier</h2>
          {before.map((v) => (
            <details key={v.version} className="group">
              <summary className="flex cursor-pointer list-none items-baseline gap-3 rounded-lg py-2 text-[13px] text-neutral-300 hover:text-neutral-50">
                <span className="w-11 shrink-0 tabular-nums text-neutral-500">{v.version}</span>{v.title}
              </summary>
              <ul className="pb-2">{v.items.map((it, i) => <Item key={i} {...it} onGo={onGo} />)}</ul>
            </details>
          ))}
        </div>
        <footer className="relative flex justify-end px-7 pb-6 pt-3">
          <button type="button" onClick={onClose} className="btn btn-primary px-5 py-2 text-[13px] font-medium">Got it</button>
        </footer>
      </motion.section>
    </motion.div>
  );
}
