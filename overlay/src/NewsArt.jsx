import { AnimatePresence, motion } from "motion/react";
import { ease } from "./Page.jsx";

// D93: What's new, shown. One small scene per item, drawn here and played while its item is lit.
// Every scene rests on its last frame, which is also all of it under reduced motion.
const W = 580, H = 172;
const SKY = "#38bdf8", EME = "#34d399", AMB = "#fbbf24", ROSE = "#fb7185", INK = "#e5e7eb", DIM = "#6b7280", CARD = "#1b1c21", LINE = "#2b2e37";
const go = (delay, duration = 0.5, more = {}) => ({ duration, delay, ease, ...more });
const Say = ({ x, y, children, fill = INK, size = 12.5, weight = 500, ...rest }) => <motion.text x={x} y={y} fill={fill} fontSize={size} fontWeight={weight} {...rest}>{children}</motion.text>;
const fade = (d) => ({ initial: { opacity: 0 }, animate: { opacity: 1 }, transition: go(d, 0.3) });

const ROADS = "M0 132C90 118 130 150 220 128S380 96 580 118M60 0C70 60 40 110 66 172M330 0C318 50 352 100 338 172M0 52C120 70 210 30 330 56S500 20 580 40M452 0C470 60 440 110 470 172";
const WAY = "M96 138C150 128 170 146 220 128C262 114 300 118 336 104C330 84 322 70 330 56C380 62 420 44 452 30";
const Streets = () => <path d={ROADS} fill="none" stroke={LINE} strokeWidth="5" strokeLinecap="round" />;
const Pin = ({ x, y, d, children }) => (
  <motion.g initial={{ opacity: 0, y: -14 }} animate={{ opacity: 1, y: 0 }} transition={go(d, 0.4)}>
    <circle cx={x} cy={y} r="11" fill={SKY} stroke="#101116" strokeWidth="3" /><text x={x} y={y + 4} textAnchor="middle" fontSize="11" fontWeight="700" fill="#082f49">{children}</text>
  </motion.g>
);
const Tag = ({ x, y, w, d, children }) => <motion.g {...fade(d)}><rect x={x} y={y} width={w} height="26" rx="13" fill="#0c0d10" /><text x={x + w / 2} y={y + 17} textAnchor="middle" fontSize="12.5" fontWeight="600" fill={INK}>{children}</text></motion.g>;

const Route = () => (<>
  <Streets />
  <motion.path d={WAY} fill="none" stroke={SKY} strokeWidth="5" strokeLinecap="round" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 1.7, delay: 0.25, ease: "easeInOut" }} />
  <Pin x={96} y={138} d={0.05}>1</Pin><Pin x={220} y={128} d={0.75}>2</Pin><Pin x={330} y={56} d={1.35}>3</Pin><Pin x={452} y={30} d={1.85}>4</Pin>
  <Tag x={470} y={60} w={86} d={2.1}>23 km</Tag>
</>);

const Field = ({ y, label, value, d }) => (<g>
  <rect x="150" y={y} width="180" height="28" rx="8" fill="#121318" /><text x="162" y={y + 18} fontSize="11.5" fill={DIM}>{label}</text>
  <motion.text x="222" y={y + 18} fontSize="12.5" fontWeight="600" fill={INK} initial={{ clipPath: "inset(0 100% 0 0)" }} animate={{ clipPath: "inset(0 0% 0 0)" }} transition={{ duration: 0.45, delay: d, ease: "linear" }}>{value}</motion.text>
</g>);
const Book = () => (<>
  <rect x="134" y="14" width="312" height="144" rx="14" fill={CARD} />
  <Field y={30} label="From" value="Delhi" d={0.3} /><Field y={66} label="To" value="Mumbai" d={0.8} /><Field y={102} label="Day" value="Friday" d={1.3} />
  <rect x="348" y="102" width="82" height="28" rx="14" fill={EME} /><text x="389" y="121" textAnchor="middle" fontSize="12.5" fontWeight="700" fill="#052e1f">Pay</text>
  <motion.g initial={{ x: 0, y: 0 }} animate={{ x: [0, 0, 62], y: [-86, 0, 14] }} transition={{ duration: 1.9, delay: 0.3, times: [0, 0.72, 1], ease: "easeInOut" }}>
    <path d="M268 108l6 16 2.4-6.4 6.4-2.4z" fill={SKY} stroke="#fff" strokeWidth="1.2" strokeLinejoin="round" /></motion.g>
  <Say x={348} y={92} fill={DIM} size={11.5} {...fade(2.3)}>This one is yours</Say>
</>);

const Traffic = () => (<>
  <path d="M30 104H550" stroke={LINE} strokeWidth="26" strokeLinecap="round" />
  {[["M30 104H210", EME, 0.1], ["M216 104H350", ROSE, 0.6], ["M356 104H420", AMB, 0.9], ["M426 104H550", EME, 1.1]].map(([d, c, t]) => (
    <motion.path key={d} d={d} stroke={c} strokeWidth="6" strokeLinecap="round" initial={{ pathLength: 0, opacity: 0 }} animate={{ pathLength: 1, opacity: 1 }} transition={go(t, 0.5)} />))}
  <motion.g initial={{ x: 0 }} animate={{ x: [0, 180, 300, 470] }} transition={{ duration: 3.4, delay: 0.4, times: [0, 0.2, 0.8, 1], ease: "linear" }}>
    <rect x="34" y="94" width="34" height="19" rx="6" fill="#f8fafc" /><rect x="50" y="97" width="9" height="13" rx="2.5" fill="#475569" /></motion.g>
  <Say x={30} y={56} size={26} weight={650} {...fade(0.2)}>50 min</Say><Say x={132} y={55} fill="#fda4af" {...fade(0.9)}>19 of them in queues now</Say>
</>);

const Direct = () => (<>
  <motion.g style={{ transformOrigin: "152px 86px" }} initial={{ opacity: 1, scale: 1 }} animate={{ opacity: 0, scale: 0.86 }} transition={go(1.1, 0.28)}>
    <rect x="44" y="26" width="216" height="120" rx="12" fill={CARD} /><path d="M44 52H260" stroke={LINE} /><text x="58" y="44" fontSize="11.5" fill={DIM}>File Explorer</text>
    <motion.path d="M240 35l8 8m0-8-8 8" stroke={INK} strokeWidth="1.6" strokeLinecap="round" initial={{ opacity: 0.5 }} animate={{ opacity: 1 }} transition={go(0.8, 0.2)} />
    {[72, 92, 112].map((y) => <rect key={y} x="58" y={y} width={y === 92 ? 120 : 160} height="7" rx="3.5" fill={LINE} />)}</motion.g>
  <Say x={152} y={92} textAnchor="middle" fill={DIM} {...fade(1.5)}>Closed.</Say>
  <text x="330" y="62" fontSize="12.5" fontWeight="600" fill={INK}>Spotify</text><rect x="330" y="80" width="200" height="6" rx="3" fill={LINE} />
  <motion.rect x="330" y="80" height="6" rx="3" fill={SKY} initial={{ width: 160 }} animate={{ width: 80 }} transition={go(1.9, 0.6)} />
  <motion.circle cy="83" r="9" fill="#f8fafc" initial={{ cx: 490 }} animate={{ cx: 410 }} transition={go(1.9, 0.6)} />
  <text x="330" y="118" fontSize="11.5" fill={DIM}>The rest of the PC stays as loud as it was.</text>
</>);

const Line = () => (<>
  <rect x="40" y="16" width="270" height="140" rx="12" fill="#e8eaee" /><rect x="40" y="16" width="270" height="24" rx="12" fill="#254d43" />
  {[56, 74, 92, 128].map((y, i) => <rect key={y} x="60" y={y} width={[120, 200, 170, 150][i]} height="7" rx="3.5" fill="#b6bcc7" />)}<rect x="60" y="110" width="186" height="7" rx="3.5" fill="#4b5563" />
  <motion.rect x="52" y="102" width="204" height="23" rx="7" fill={AMB} fillOpacity="0.32" stroke={AMB} strokeWidth="2" initial={{ opacity: 0, scale: 1.12 }} animate={{ opacity: 1, scale: 1 }} style={{ transformOrigin: "154px 113px" }} transition={go(1.1, 0.35)} />
  {["Two places left on the trip", "Notebooks due Friday, 5 pm", "Meet at the north gate"].map((t, i) => (
    <motion.g key={t} initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} transition={go(0.1 + i * 0.12, 0.35)}>
      <motion.rect x="338" y={34 + i * 38} width="206" height="30" rx="9" initial={{ fill: "#15161b" }} animate={{ fill: i === 1 ? "#4a3a10" : "#15161b" }} transition={go(0.8, 0.25)} />
      <text x="352" y={54 + i * 38} fontSize="12.5" fill={INK}>{t}</text></motion.g>))}
</>);

const Pill = () => (<>
  <motion.rect y="60" height="46" rx="23" fill="#0b0c0f" stroke={LINE} initial={{ x: 232, width: 116 }} animate={{ x: 90, width: 400 }} transition={go(0.4, 0.5)} />
  <motion.g initial={{ x: 142 }} animate={{ x: 0 }} transition={go(0.4, 0.5)}><circle cx="114" cy="83" r="4.5" fill={SKY} /><text x="128" y="88" fontSize="14" fontWeight="650" fill="#fff">Jimmy</text></motion.g>
  <motion.g {...fade(0.8)}>
    {[0, 1, 2, 3].map((i) => <motion.rect key={i} x={186 + i * 6} y="76" width="3" height="14" rx="1.5" fill={SKY} style={{ transformOrigin: `${187 + i * 6}px 83px` }} animate={{ scaleY: [0.4, 1, 0.5, 0.9, 0.4] }} transition={{ duration: 1.1, delay: i * 0.13, repeat: 2 }} />)}
    <text x="216" y="88" fontSize="13" fill="#d4d4d8">Listening</text></motion.g>
  {["Timeline", "Insights", "Map"].map((t, i) => <Say key={t} x={[298, 366, 434][i]} y={88} size={13} fill={INK} {...fade(1 + i * 0.12)}>{t}</Say>)}
  <Say x={128} y={134} fill={DIM} size={11.5} {...fade(1.7)}>status</Say><Say x={216} y={134} fill={DIM} size={11.5} {...fade(1.9)}>click to type</Say>
</>);

const Deadline = () => (<>
  {[["Offer ends in 2 hours", 0.7], ["Usage resets Monday", 1.0], ["Form was due 3 January", 1.3]].map(([t, d], i) => (
    <motion.g key={t} initial={{ opacity: 1, x: 0 }} animate={{ opacity: 0.0, x: -46 }} transition={go(d, 0.45)}><rect x="60" y={18 + i * 47} width="210" height="38" rx="11" fill={CARD} /><text x="78" y={42 + i * 47} fontSize="12.5" fill="#a3a3a3">{t}</text></motion.g>))}
  <motion.g initial={{ x: 0 }} animate={{ x: -150 }} transition={go(1.7, 0.5)}><rect x="320" y="58" width="240" height="56" rx="14" fill={CARD} /><circle cx="346" cy="86" r="12" fill={ROSE} fillOpacity="0.2" /><circle cx="346" cy="86" r="4" fill={ROSE} />
    <text x="368" y="82" fontSize="13" fontWeight="650" fill={INK}>Notebooks due Friday, 5 pm</text><text x="368" y="100" fontSize="11.5" fill={DIM}>Yours, and still ahead</text></motion.g>
</>);

const Screen = () => (<>
  <Say x={290} y={74} textAnchor="middle" fill={DIM} size={12}>“What&rsquo;s on my screen?”</Say>
  <text x="60" y="110" fontSize="11.5" fill={DIM}>before</text><rect x="110" y="101" width="410" height="10" rx="5" fill={LINE} /><motion.rect x="110" y="101" height="10" rx="5" fill="#64748b" initial={{ width: 0 }} animate={{ width: 410 }} transition={{ duration: 3, ease: "linear" }} /><text x="528" y="110" fontSize="11.5" fill={DIM}>45 s</text>
  <text x="60" y="138" fontSize="11.5" fill={INK}>now</text><motion.rect x="110" y="129" height="10" rx="5" fill={SKY} initial={{ width: 0 }} animate={{ width: 60 }} transition={{ duration: 0.44, ease: "linear" }} /><Say x={180} y={138} size={11.5} {...fade(0.5)}>about 6 s, then the text answers</Say>
</>);

// D97: notes come in, the shared words join them, the ones a question needs light up.
const DOTS = [[150, 44, SKY], [96, 96, SKY], [214, 122, AMB], [382, 42, EME], [470, 74, EME], [420, 132, ROSE], [186, 78, SKY], [520, 122, ROSE]];
const Brain = () => (<>
  {DOTS.map(([x, y, c], i) => <motion.line key={i} x1={290} y1={86} x2={x} y2={y} stroke={c} strokeOpacity="0.35" strokeWidth="1.5" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={go(0.1 + i * 0.06, 0.4)} />)}
  {[[0, 3], [2, 5], [1, 2]].map(([a, b], i) => <motion.path key={i} d={`M${DOTS[a][0]} ${DOTS[a][1]}L${DOTS[b][0]} ${DOTS[b][1]}`} stroke={i ? LINE : "#e0f2fe"} strokeWidth={i ? 1.5 : 2.5} initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={go(1 + i * 0.12, 0.5)} />)}
  {DOTS.map(([x, y, c], i) => <motion.circle key={i} cx={x} cy={y} fill={c} initial={{ r: 0 }} animate={{ r: i === 0 || i === 3 ? 9 : 6 }} transition={go(0.15 + i * 0.06, 0.35)} />)}
  <circle cx="290" cy="86" r="20" fill={INK} /><text x="290" y="90.5" textAnchor="middle" fontSize="12.5" fontWeight="700" fill="#111827">You</text>
</>);

export const SCENES = { brain: Brain, route: Route, book: Book, traffic: Traffic, direct: Direct, line: Line, pill: Pill, deadline: Deadline, screen: Screen };

export default function Stage({ art, still }) {
  const Scene = SCENES[art];
  return (
    <div aria-hidden className="relative mx-7 mb-2 h-[172px] shrink-0 overflow-hidden rounded-2xl bg-[#101116]">
      <AnimatePresence initial={false}>
        <motion.svg key={art} viewBox={`0 0 ${W} ${H}`} className="absolute inset-0 size-full" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: still ? 0 : 0.22 }}>
          {Scene && <Scene />}
        </motion.svg>
      </AnimatePresence>
    </div>
  );
}
