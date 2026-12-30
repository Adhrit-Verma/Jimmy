import { useMemo, useState } from "react";
import { motion } from "motion/react";
import { ease } from "./Page.jsx";

// D97: the second brain, drawn. Each dot is one thing Jimmy keeps, around its kind; a line between two
// is a word they share, the same line jimmy/brain.py walks when you ask something. The dots that went
// with your last request are lit. Placed once per set of notes, before the first painting: nothing drifts.
const KINDS = { fact: ["Told me", "#38bdf8"], word: ["Your words", "#a78bfa"], goal: ["Goals", "#34d399"], reminder: ["Reminders", "#fbbf24"],
  place: ["Places", "#fb923c"], project: ["Projects", "#60a5fa"], person: ["People", "#f472b6"], interest: ["Interests", "#2dd4bf"] };
const W = 1000, H = 400, MANY = 46;                 // past MANY, only lit and pointed-at dots carry their name
const short = (s, n = 24) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

export function place(nodes, links) {
  const kinds = Object.keys(KINDS).filter((k) => nodes.some((n) => n.kind === k)), named = nodes.length <= MANY;
  const at = [{ x: W / 2, y: H / 2, w: 60, h: 44, fixed: true }];
  const total = kinds.reduce((a, k) => a + 2 + nodes.filter((n) => n.kind === k).length, 0);
  let turn = -Math.PI / 2;
  for (const k of kinds) {                                                       // a kind gets as much of the circle as it has notes
    const part = ((2 + nodes.filter((n) => n.kind === k).length) / total) * 2 * Math.PI, a = turn + part / 2;
    at.push({ x: W / 2 + Math.cos(a) * 230, y: H / 2 + Math.sin(a) * 95, a, part, w: KINDS[k][0].length * 7 + 22, h: 34, hub: 0 });
    turn += part;
  }
  const seen = {};
  nodes.forEach((n) => {
    const hub = 1 + kinds.indexOf(n.kind), i = (seen[n.kind] = (seen[n.kind] || 0) + 1), many = nodes.filter((x) => x.kind === n.kind).length;
    const a = at[hub].a + ((i - 0.5) / many - 0.5) * at[hub].part, r = 1.75 + (i % 3) * 0.28;
    at.push({ x: W / 2 + Math.cos(a) * 230 * r, y: H / 2 + Math.sin(a) * 95 * r, hub, w: named ? short(n.name).length * 5.7 + 14 : 20, h: named ? 34 : 20 });
  });
  const first = 1 + kinds.length;
  const springs = [...at.slice(1).map((p, i) => [p.hub, i + 1, p.hub ? 88 : 150, p.hub ? 0.05 : 0.09]), ...links.map(([a, b]) => [first + a, first + b, 90, 0.003])];
  for (let step = 0; step < 260; step++) {
    const heat = 1 - step / 260;
    for (const [a, b, len, k] of springs) {
      const p = at[a], q = at[b], dx = (q.x - p.x) * 0.66, dy = (q.y - p.y) * 1.45, d = Math.hypot(dx, dy) || 1, f = ((d - len) / d) * k * heat;
      if (!p.fixed) { p.x += (dx * f) / 0.66; p.y += (dy * f) / 1.45; }
      if (!q.fixed) { q.x -= (dx * f) / 0.66; q.y -= (dy * f) / 1.45; }
    }
    for (let i = 0; i < at.length; i++) for (let j = 0; j < i; j++) {             // names never lie on each other: boxes, pushed apart the short way
      const p = at[i], q = at[j], ox = (p.w + q.w) / 2 - Math.abs(p.x - q.x), oy = (p.h + q.h) / 2 - Math.abs(p.y - q.y);
      if (ox <= 0 || oy <= 0) continue;
      const [ax, by, s] = ox < oy ? ["x", ox, p.x < q.x ? -1 : 1] : ["y", oy, p.y < q.y ? -1 : 1];
      const both = !p.fixed && !q.fixed;
      if (!p.fixed) p[ax] += (s * by) / (both ? 2 : 1);
      if (!q.fixed) q[ax] -= (s * by) / (both ? 2 : 1);
    }
    for (const p of at) { p.x = Math.max(p.w / 2 + 4, Math.min(W - p.w / 2 - 4, p.x)); p.y = Math.max(16, Math.min(H - 26, p.y)); }
  }
  return { kinds, first, at };
}

export default function Brain({ data }) {
  const { nodes, links } = data;
  const [on, setOn] = useState(null), [kept, setKept] = useState(null);           // pointed at; clicked
  const key = nodes.map((n) => n.kind + n.name).join("|");
  const { kinds, first, at } = useMemo(() => place(nodes, links), [key]);
  const now = on ?? kept, n = nodes[now];
  const near = useMemo(() => new Map(links.flatMap(([a, b, why]) => (a === now ? [[b, why]] : b === now ? [[a, why]] : []))), [now, links]);
  const used = nodes.filter((x) => x.used).length, named = nodes.length <= MANY;
  const dim = (i) => n && i !== now && !near.has(i);
  if (!nodes.length) return null;
  return (
    <section className="relative overflow-hidden rounded-2xl bg-white/[0.035]" onPointerLeave={() => setOn(null)}>
      <motion.svg viewBox={`0 0 ${W} ${H}`} className="block w-full select-none" role="group" aria-label={`Map of ${nodes.length} things Jimmy keeps`}
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.3, ease }} onClick={() => setKept(null)}>
        {kinds.map((k, i) => <line key={k} x1={at[0].x} y1={at[0].y} x2={at[i + 1].x} y2={at[i + 1].y} stroke="#fff" strokeOpacity={0.1} />)}
        {nodes.map((x, i) => { const p = at[first + i], h = at[p.hub]; return <line key={i} x1={h.x} y1={h.y} x2={p.x} y2={p.y} stroke={KINDS[x.kind][1]} strokeOpacity={dim(i) ? 0.06 : 0.22} />; })}
        {links.map(([a, b]) => {
          const p = at[first + a], q = at[first + b], lit = n ? a === now || b === now : nodes[a].used && nodes[b].used;
          return <path key={`${a}-${b}`} d={`M${p.x} ${p.y}Q${(p.x + q.x) / 2 + (q.y - p.y) * 0.12} ${(p.y + q.y) / 2 - (q.x - p.x) * 0.12} ${q.x} ${q.y}`} fill="none"
            stroke={lit ? "#e0f2fe" : "#fff"} strokeOpacity={lit ? 0.75 : n ? 0.05 : 0.2} strokeWidth={lit ? 1.6 : 1} strokeDasharray={lit ? undefined : "2 4"} />;
        })}
        <circle cx={at[0].x} cy={at[0].y} r={17} fill="#f5f5f5" />
        <text x={at[0].x} y={at[0].y + 4} textAnchor="middle" className="fill-neutral-900 text-[11.5px] font-semibold">You</text>
        {kinds.map((k, i) => (
          <g key={k} opacity={n && n.kind !== k ? 0.45 : 1}>
            <rect x={at[i + 1].x - at[i + 1].w / 2 + 3} y={at[i + 1].y - 12} width={at[i + 1].w - 6} height={24} rx={12} fill="#17181c" />
            <rect x={at[i + 1].x - at[i + 1].w / 2 + 3} y={at[i + 1].y - 12} width={at[i + 1].w - 6} height={24} rx={12} fill={KINDS[k][1]} fillOpacity={0.16} />
            <text x={at[i + 1].x} y={at[i + 1].y + 4} textAnchor="middle" fill={KINDS[k][1]} className="text-[12px] font-medium">{KINDS[k][0]}</text>
          </g>
        ))}
        {nodes.map((x, i) => {
          const p = at[first + i], c = KINDS[x.kind][1], strong = i === now || near.has(i) || x.used;
          return (
            <g key={i} role="button" tabIndex={0} aria-label={`${KINDS[x.kind][0]}: ${x.name}`} aria-pressed={i === kept} className="cursor-pointer outline-none"
              opacity={dim(i) ? 0.28 : 1} onPointerEnter={() => setOn(i)} onFocus={() => setOn(i)} onBlur={() => setOn(null)}
              onClick={(e) => { e.stopPropagation(); setKept(i === kept ? null : i); }}
              onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setKept(i === kept ? null : i); } }}>
              <rect x={p.x - Math.max(p.w, 24) / 2} y={p.y - 12} width={Math.max(p.w, 24)} height={Math.max(p.h, 24)} fill="transparent" />
              {(x.used || i === now) && <circle cx={p.x} cy={p.y} r={11} fill={c} fillOpacity={0.25} />}
              <circle cx={p.x} cy={p.y} r={strong ? 6 : 4.5} fill={c} />
              {(named || strong) && <text x={p.x} y={p.y + 18} textAnchor="middle" className={`text-[10.5px] ${strong ? "fill-neutral-50" : "fill-neutral-400"}`}
                stroke="#141518" strokeWidth={3} paintOrder="stroke">{short(x.name)}</text>}
            </g>
          );
        })}
      </motion.svg>
      <div className="min-h-[62px] px-5 pb-4 text-[13px] leading-relaxed">
        {n ? <>
          <p className="line-clamp-3 whitespace-pre-line text-neutral-100">{n.text}</p>
          {near.size > 0 && <p className="mt-1 text-[12px] text-neutral-500">Linked with {[...near].map(([i, why]) => `${short(nodes[i].name, 34)} (${why.join(", ")})`).join(", ")}</p>}
        </> : <p className="text-neutral-500">{used ? `The ${used === 1 ? "bright dot is the note" : `${used} bright dots are the notes`} I used for your last request.` : "Ask me something, and the notes I use for it light up here."} Dotted lines join notes that share a word.</p>}
      </div>
    </section>
  );
}
