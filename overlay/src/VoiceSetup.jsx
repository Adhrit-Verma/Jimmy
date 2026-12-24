import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Check, X } from "lucide-react";
import { ease } from "./Page.jsx";

// D87: Jimmy learns a microphone. Python leads (ambient/voice.py); this shows what to say, a live
// level, and what it heard. The sound is never kept.
const bridge = window.jimmy;
const ASK = { quiet: "Stay quiet for a moment", name: "Say my name, then pause", read: "Read this aloud", soft: "Now softly, as if someone's asleep" };
const BARS = [0.45, 0.8, 1, 0.7, 0.5];

export default function VoiceSetup({ onClose }) {
  const [v, setV] = useState(null);
  const [error, setError] = useState("");
  const live = useRef(true);
  const start = () => {
    setV(null); setError(""); live.current = true;
    bridge?.api("settings_voice_setup", { op: "start" }).then((r) => { if (!r || r.error) setError(r?.error || "Jimmy didn't answer."); }).catch(() => setError("Jimmy didn't answer."));
  };
  useEffect(() => {
    const off = bridge?.onEvent((ev) => {
      if (ev.type !== "voice_setup") return;
      if (ev.done) live.current = false;
      if (ev.error) setError(ev.error);
      else if (ev.cancelled) setError("The microphone changed, or this was stopped.");
      else setV(ev);
    });
    const stop = () => { if (live.current) bridge?.api("settings_voice_setup", { op: "stop" }); };
    const hidden = () => { if (document.hidden) { stop(); onClose(); } };
    document.addEventListener("visibilitychange", hidden);
    start();
    return () => { document.removeEventListener("visibilitychange", hidden); off?.(); stop(); };
  }, []);
  const done = v?.done;
  const level = v?.level || 0;
  const [right, of] = done ? v.words : [0, 0];
  return (
    <motion.div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-6" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
      <motion.section role="dialog" aria-modal="true" aria-labelledby="vs" tabIndex={-1} ref={(el) => { if (el && !el.contains(document.activeElement)) el.focus(); }}
        onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}
        initial={{ y: 14, scale: 0.985 }} animate={{ y: 0, scale: 1 }} transition={{ duration: 0.24, ease }}
        className="glass relative w-[600px] overflow-hidden rounded-3xl px-9 pb-8 pt-7 text-center outline-none">
        <div aria-hidden className="pointer-events-none absolute left-1/2 top-[-190px] size-96 -translate-x-1/2 rounded-full bg-sky-400 blur-3xl transition-opacity duration-150" style={{ opacity: 0.08 + level * 0.16 }} />
        <button type="button" onClick={onClose} aria-label="Close" className="absolute right-5 top-5 rounded-full p-1.5 text-neutral-400 hover:bg-white/10 hover:text-neutral-100"><X size={15} /></button>
        <p className="relative truncate px-8 text-[12.5px] text-neutral-500">{v?.mic || "Your microphone"}</p>
        <div aria-hidden className="relative mx-auto my-7 flex h-16 items-center justify-center gap-[7px]">
          {done ? <span className="disc size-16 bg-emerald-400/15 text-emerald-300"><Check size={28} /></span>
            : BARS.map((k, i) => <span key={i} className="w-[9px] rounded-full bg-gradient-to-b from-sky-300 to-sky-500 transition-transform duration-100" style={{ height: 64, transform: `scaleY(${0.14 + 0.86 * k * level})` }} />)}
        </div>
        <div aria-live="polite" className="relative min-h-[132px]">
          {error ? <><h1 id="vs" className="hero !text-[23px]">That didn&rsquo;t work</h1><p className="mt-2 text-[13.5px] text-neutral-400">{error}</p></>
            : done ? <><h1 id="vs" className="hero !text-[23px]">I know this microphone now</h1>
              <p className="mx-auto mt-2 max-w-[44ch] text-[13.5px] leading-relaxed text-neutral-400">
                I got {right} of {of} words. {v.gain > 1.3 ? "It's a quiet one, so I lift its sound. " : ""}I&rsquo;ll use this whenever it&rsquo;s connected.</p></>
              : <AnimatePresence mode="wait" initial={false}>
                <motion.div key={v ? v.step : "wait"} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.16 }}>
                  <p className="text-[13px] text-neutral-400">{v ? ASK[v.kind] : "One moment"}</p>
                  <h1 id="vs" className="hero mx-auto mt-2 max-w-[24ch] !text-[27px] !leading-tight">{!v ? "" : v.kind === "quiet" ? "Shh" : `“${v.text}”`}</h1>
                  {v?.need > 1 && <div className="mt-4 flex justify-center gap-1.5" aria-label={`${v.got} of ${v.need}`}>
                    {Array.from({ length: v.need }, (_, i) => <span key={i} className={`size-2 rounded-full transition-colors duration-150 ${i < v.got ? "bg-sky-400" : "bg-white/15"}`} />)}</div>}
                </motion.div>
              </AnimatePresence>}
        </div>
        <p role="status" className="relative mt-3 min-h-[20px] text-[13px] text-amber-200">{!done && !error ? v?.hint : ""}</p>
        <div className="relative mt-5 flex items-center justify-between">
          <span className="text-[12px] text-neutral-500">{done || error ? "" : v ? `Step ${v.step + 1} of ${v.steps}` : ""}</span>
          {done || error ? <span className="flex gap-2">
            <button type="button" onClick={start} className="btn px-4 py-2 text-[13px]">{error ? "Try again" : "Redo"}</button>
            <button type="button" onClick={onClose} className="btn btn-primary px-5 py-2 text-[13px] font-medium">Done</button></span>
            : <button type="button" onClick={onClose} className="btn btn-ghost px-3 py-1.5 text-[12.5px]">Not now</button>}
        </div>
      </motion.section>
    </motion.div>
  );
}
