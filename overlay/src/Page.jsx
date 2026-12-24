import { motion } from "motion/react";

// D85: how a page of Jimmy's window opens: a sentence Jimmy says about itself, the value lit in
// the page's colour. Settings and Memory share it.
export const ease = [0.165, 0.84, 0.44, 1];

export function Hero({ tint, children, sub, figure }) {
  return (
    <motion.header initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.24, ease }}
      className="relative mb-7 flex items-end justify-between gap-6 pt-3">
      <div aria-hidden className="pointer-events-none absolute -left-12 -top-36 size-80 rounded-full opacity-[0.13] blur-3xl" style={{ background: tint }} />
      <div className="relative min-w-0" style={{ "--tint": tint }}>
        <h1 className="hero">{children}</h1>
        {sub && <p className="mt-2 max-w-[64ch] text-[13px] leading-relaxed text-neutral-400">{sub}</p>}
      </div>
      {figure && <div className="relative shrink-0">{figure}</div>}
    </motion.header>
  );
}
