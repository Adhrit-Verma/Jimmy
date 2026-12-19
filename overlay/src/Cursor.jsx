import { useEffect, useRef, useState } from "react";
import { animate, AnimatePresence, motion, useMotionValue, useReducedMotion, useTransform } from "motion/react";

// D78: Jimmy's own pointer. One cursor for a whole task: it glides from where it is to the next
// control along a slight curve, ease in and out, and leans the way it's going. Python sends how
// long the move takes (`ms`) and presses only when it has arrived, so what you see is what happens.
const EASE = [0.65, 0, 0.35, 1];                       // cubic in-out
const TRAIL = 5;

// A point on the curve from a to b at t; the bow is to the side, at most 70 px.
function along(a, b, t) {
  const dx = b[0] - a[0], dy = b[1] - a[1], d = Math.hypot(dx, dy) || 1;
  const bow = Math.min(70, d * 0.14) * (dx >= 0 ? -1 : 1);
  const cx = (a[0] + b[0]) / 2 - (dy / d) * bow, cy = (a[1] + b[1]) / 2 + (dx / d) * bow, u = 1 - t;
  return [u * u * a[0] + 2 * u * t * cx + t * t * b[0], u * u * a[1] + 2 * u * t * cy + t * t * b[1]];
}

function Dot({ path, i }) {
  // The trail: the same curve, a few moments behind, gone when it stands still.
  const at = useTransform(path, (p) => along(p.a, p.b, Math.max(0, p.t - (i + 1) * 0.055)));
  const x = useTransform(at, (v) => v[0]), y = useTransform(at, (v) => v[1]);
  const opacity = useTransform(path, (p) => (p.far ? Math.sin(Math.PI * p.t) * (0.5 - i * 0.085) : 0));
  const size = 8 - i;
  return <motion.div className="absolute left-0 top-0 rounded-full bg-sky-400" style={{ x, y, opacity, width: size, height: size }} />;
}

// What Jimmy types, letter by letter, in step with the box (Python sends the same `ms`).
function Typing({ text, ms }) {
  const [n, setN] = useState(0);
  const still = useReducedMotion();
  useEffect(() => {
    if (still) { setN(text.length); return; }
    const c = animate(0, text.length, { duration: ms / 1000, ease: "linear", onUpdate: (v) => setN(Math.round(v)) });
    return () => { c.stop(); };
  }, [text, ms, still]);
  const from = Math.max(0, n - 34);
  return (
    <motion.div initial={{ opacity: 0, y: -6, scale: 0.9 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, scale: 0.94 }}
      transition={{ type: "spring", stiffness: 420, damping: 28 }}
      className="mt-1.5 flex h-8 w-max items-center rounded-xl bg-neutral-900/95 px-3 text-[13px] text-neutral-100 shadow-xl ring-1 ring-sky-400/40">
      {from > 0 && <span className="text-neutral-500">…</span>}
      <span className="whitespace-pre">
        {[...text.slice(from, n)].map((ch, i) => (
          <motion.span key={from + i} className="inline-block whitespace-pre" initial={still ? false : { opacity: 0, y: 7, scale: 1.35, color: "#7dd3fc" }}
            animate={{ opacity: 1, y: 0, scale: 1, color: "#f5f5f5" }} transition={{ duration: 0.16, ease: "easeOut" }}>{ch}</motion.span>
        ))}
      </span>
      <motion.span className="ml-0.5 h-4 w-[2px] rounded-full bg-sky-400" animate={n < text.length || still ? { opacity: 1 } : { opacity: [1, 1, 0, 0] }}
        transition={{ duration: 0.9, repeat: Infinity, times: [0, 0.5, 0.5, 1] }} />
    </motion.div>
  );
}

export function VirtualCursor({ c }) {
  const still = useReducedMotion();
  const [x, y, w, h] = c.box;
  const to = [x + Math.min(w / 2, Math.max(w * 0.18, 60)), y + h / 2];    // a long row: near its name, not its middle
  // It comes from where it last was (a pause between steps hides it), or out of the pill.
  const home = c.at?.current && Date.now() - c.at.current.when < 20000 ? c.at.current.p : [window.innerWidth / 2, 24];
  const path = useMotionValue({ a: home, b: home, t: 1, far: false });
  const last = useRef(home);
  useEffect(() => {
    const a = last.current, d = Math.hypot(to[0] - a[0], to[1] - a[1]);
    if (still || d < 2) { last.current = to; path.set({ a: to, b: to, t: 1, far: false }); return; }
    const run = animate(0, 1, { duration: (c.ms || 420) / 1000, ease: EASE, onUpdate: (t) => {
      path.set({ a, b: to, t, far: d > 90 });
      last.current = along(a, to, t);                                    // a new target mid-way starts from here
      if (c.at) c.at.current = { p: last.current, when: Date.now() };
    } });
    return () => { run.stop(); };
  }, [c.id]);                                                           // eslint-disable-line react-hooks/exhaustive-deps
  const at = useTransform(path, (p) => along(p.a, p.b, p.t));
  const px = useTransform(at, (v) => v[0]), py = useTransform(at, (v) => v[1]);
  const lean = useTransform(path, (p) => (p.far ? Math.sin(Math.PI * p.t) * Math.max(-14, Math.min(14, (p.b[0] - p.a[0]) / 40)) : 0));
  const label = c.label.length > 40 ? `${c.label.slice(0, 38)}…` : c.label;
  const arrive = still ? 0 : (c.ms || 420) / 1000;
  return (
    <motion.div className="pointer-events-none absolute inset-0 z-[105]" initial={{ opacity: 0 }} animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: 0.35 } }} transition={{ duration: 0.15 }}>
      <AnimatePresence>
        {/* what it's going to: fades in as the pointer gets there */}
        <motion.div key={c.id} className="absolute rounded-lg ring-2 ring-sky-400/90 shadow-[0_0_0_6px_rgba(56,189,248,0.14)]"
          initial={{ opacity: 0, scale: 1.12 }} animate={{ opacity: 1, scale: c.pressed ? 0.97 : 1 }} exit={{ opacity: 0, transition: { duration: 0.15 } }}
          transition={{ duration: 0.22, ease: "easeOut", delay: c.pressed ? 0 : arrive * 0.6 }}
          style={{ left: x - 4, top: y - 4, width: w + 8, height: h + 8 }} />
      </AnimatePresence>
      {Array.from({ length: TRAIL }, (_, i) => <Dot key={i} path={path} i={i} />)}
      <motion.div className="absolute left-0 top-0" style={{ x: px, y: py }}>
        <AnimatePresence>
          {c.pressed && [0, 1].map((i) => (
            <motion.div key={`${c.pressed}-${i}`} className="absolute -left-5 -top-5 size-10 rounded-full border-2 border-sky-300"
              initial={{ scale: 0.2, opacity: 0.9 }} animate={{ scale: 1.5 + i * 0.5, opacity: 0 }} transition={{ duration: 0.5, ease: "easeOut", delay: i * 0.09 }} />
          ))}
        </AnimatePresence>
        <motion.div style={{ rotate: lean }}>
          <motion.svg key={c.pressed || "up"} width="26" height="26" viewBox="0 0 24 24" initial={false}
            animate={c.pressed && !still ? { scale: [1, 0.74, 1.06, 1] } : { scale: 1 }} transition={{ duration: 0.32, ease: "easeOut" }}
            style={{ originX: 0.12, originY: 0.1 }} className="-ml-[3px] -mt-[2px] drop-shadow-[0_2px_8px_rgba(56,189,248,0.7)]">
            <path d="M3 2l7.5 19 2.6-7.6L21 11z" fill="#38bdf8" stroke="#082f49" strokeWidth="1.3" strokeLinejoin="round" />
          </motion.svg>
        </motion.div>
        <div className="ml-5 -mt-0.5">
          <AnimatePresence mode="wait">
            {c.typing
              ? <Typing key={`t${c.id}`} text={c.typing} ms={c.typeMs || 500} />
              : <motion.span key={`l${c.id}`} initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
                  transition={{ duration: 0.18, delay: arrive * 0.55 }}
                  className="block w-max rounded-full bg-sky-500/95 px-2.5 py-0.5 text-[11.5px] font-medium text-white shadow-lg">
                  {c.action === "type" ? "Type into" : "Jimmy"} · {label}
                </motion.span>}
          </AnimatePresence>
        </div>
      </motion.div>
    </motion.div>
  );
}
