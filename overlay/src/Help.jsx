import { useState } from "react";
import { motion } from "motion/react";
import {
  BarChart3, Bell, CalendarClock, Check, Gauge, History, Keyboard, Lightbulb, Map as MapIcon, Mic, MousePointer2, RotateCcw, ShieldCheck,
  Sparkles, Target,
} from "lucide-react";

// 1.0.7: "users don't know what Jimmy can do". The Help tab: things to say, grouped, each one a
// click away (sent through "ask", exactly as if spoken), the keys, and what each card means.
const bridge = window.jimmy;
const ease = [0.165, 0.84, 0.44, 1];

// The chips: static, and the same words work spoken after "Jimmy, …". The pill's hover row shows the first three.
export const TRY = [
  "what's on my screen?", "set a timer for 10 minutes", "what was I reading yesterday?",
  "remind me at 5 to call mom", "find a cafe near me", "close Chrome", "stop using the camera",
  "pause for 30 minutes", "curtain", "show status",
];

// D32: every kind of card, its colour, and how long it stays if you don't touch it.
export const KINDS = {
  RECALL: { icon: History, label: "Seen before", color: "#818cf8", what: "You're looking at something you saw earlier; opens that moment." },
  FOCUS: { icon: Target, label: "Your focus", color: "#a78bfa", what: "You drifted from what you said you'd do." },
  RESUME: { icon: RotateCcw, label: "Welcome back", color: "#38bdf8", what: "Back at the PC: where you left off." },
  REMIND: { icon: Bell, label: "Reminder", color: "#fbbf24", ms: 60_000, what: "A reminder you set is due." },
  DEADLINE: { icon: CalendarClock, label: "Deadline spotted", color: "#fb7185", ms: 30_000, what: "Something on screen has a due date. “Where I saw it” lights the line in the picture." },
  SUGGEST: { icon: Lightbulb, label: "Suggestion", color: "#2dd4bf", ms: 20_000, what: "An offer to set a focus; nothing happens without a yes." },
  MIC: { icon: Mic, label: "New microphone", color: "#38bdf8", ms: 60_000, what: "A microphone I don't know yet: offers a 30-second voice setup." },
  RECAP: { icon: BarChart3, label: "Your day", color: "#34d399", ms: 20_000, what: "Where the day went, at the end of it." },
};

const GROUPS = [
  { icon: History, color: "#818cf8", title: "Find what you saw or heard", text: "Everything stays on this PC. Ask about any moment, in your own words.",
    say: ["what was I reading yesterday?", "what's on my screen?"] },
  { icon: Bell, color: "#fbbf24", title: "Reminders and timers", text: "Timers count down on the pill. Reminders and goals are in the Memory tab.",
    say: ["remind me at 5 to call mom", "set a timer for 10 minutes"] },
  { icon: MousePointer2, color: "#38bdf8", title: "Do things on your PC", text: "Open, switch, press and type in other apps. Jimmy shows its cursor first, and asks when it isn't sure.",
    say: ["close Chrome", "pause the music", "turn Spotify down", "find my resume"] },
  { icon: MapIcon, color: "#22d3ee", title: "Get around and plan", text: "Places, the way there and whole trips, on Jimmy's own map. It opens booking pages filled in; you choose and pay.",
    say: ["find a cafe near me", "plan 2 days in Jaipur", "will it rain tomorrow?"] },
  { icon: ShieldCheck, color: "#34d399", title: "Privacy", text: "Pause capture, draw the curtain, or keep the camera off. The camera is only used when you're away, unless you choose always.",
    say: ["stop using the camera", "pause for 30 minutes", "curtain"] },
  { icon: Gauge, color: "#f472b6", title: "When something seems off", text: "Click Jimmy's name on the pill: it shows listening, the camera, the AI model and its last error. “Make a diagnostic report” writes one for a bug report.",
    say: ["show status"] },
];

const KEYS = [["Ctrl Alt Space", "Ask by typing"], ["Ctrl Alt J", "Pause / resume"], ["Ctrl Alt L", "Privacy curtain"],
  ["Ctrl Alt T", "Timeline"], ["Ctrl Alt I", "Insights"]];

function Chip({ q, sent, onSend }) {
  const done = sent === q;
  return (
    <button type="button" onClick={() => onSend(q)}
      className={`btn px-3 py-1.5 text-[12.5px] ${done ? "bg-sky-500/20 text-sky-100" : ""}`}>
      {done ? <Check size={12} className="text-sky-300" /> : <Mic size={12} className="text-neutral-500" />} &ldquo;{q}&rdquo;
    </button>
  );
}

export default function Help() {
  const [sent, setSent] = useState(null);
  const send = (q) => { setSent(q); bridge?.api("ask", { q }); setTimeout(() => setSent((s) => (s === q ? null : s)), 2500); };
  return (
    <main data-scroll="help" className="min-h-0 flex-1 overflow-y-auto px-6 pb-8 pt-6 [scrollbar-width:thin]">
      <div className="mx-auto max-w-[920px]">
        <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2, ease }}>
          <h1 className="flex items-center gap-2.5 text-[22px] font-semibold tracking-[-0.01em] text-neutral-50">
            <span className="disc size-9 bg-sky-400/15 text-sky-300"><Sparkles size={17} /></span> What Jimmy can do
          </h1>
          <p className="mt-2 max-w-[640px] text-[13.5px] leading-relaxed text-neutral-400">
            Say <span className="text-neutral-100">&ldquo;Jimmy, &hellip;&rdquo;</span> and then anything below, or click it to try it now:
            the answer appears on screen. Right after Jimmy answers, you can carry on without its name.
          </p>
          <div aria-live="polite" className="mt-1 h-5 text-[12px] text-sky-300">{sent ? `Sent “${sent}”. Jimmy answers on screen.` : ""}</div>
        </motion.div>

        <div className="mt-3 grid gap-3 md:grid-cols-2">
          {GROUPS.map((g, i) => (
            <motion.section key={g.title} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.2, ease, delay: 0.03 * i }}
              className={`tone rounded-2xl p-4 ${GROUPS.length % 2 && i === GROUPS.length - 1 ? "md:col-span-2" : ""}`}>
              <div className="flex items-center gap-2.5">
                <span className="disc size-8" style={{ background: `${g.color}22`, color: g.color }}><g.icon size={15} /></span>
                <h2 className="text-[14px] font-medium text-neutral-100">{g.title}</h2>
              </div>
              <p className="mt-2 text-[12.5px] leading-relaxed text-neutral-400">{g.text}</p>
              <div className="mt-3 flex flex-wrap gap-1.5">{g.say.map((q) => <Chip key={q} q={q} sent={sent} onSend={send} />)}</div>
            </motion.section>
          ))}
        </div>

        <section className="tone mt-3 rounded-2xl p-4">
          <h2 className="label mb-3">The cards Jimmy shows</h2>
          <ul className="grid gap-x-6 gap-y-3 md:grid-cols-2">
            {Object.values(KINDS).map((k) => (
              <li key={k.label} className="flex items-start gap-2.5 text-[12.5px] leading-snug">
                <span className="disc size-7" style={{ background: `${k.color}22`, color: k.color }}><k.icon size={13} /></span>
                <span><span className="block font-medium" style={{ color: k.color }}>{k.label}</span>
                  <span className="text-neutral-400">{k.what}</span></span>
              </li>
            ))}
          </ul>
        </section>
        <section className="tone mt-3 rounded-2xl p-4">
          <h2 className="label mb-3 flex items-center gap-1.5"><Keyboard size={12} /> Keys</h2>
          <ul className="flex flex-wrap gap-x-6 gap-y-2.5">
            {KEYS.map(([k, what]) => (
              <li key={k} className="flex items-center gap-2 text-[12.5px]">
                <span className="flex gap-1">{k.split(" ").map((x) => (
                  <kbd key={x} className="wash rounded-md px-1.5 py-0.5 font-sans text-[11px] text-neutral-200">{x}</kbd>
                ))}</span>
                <span className="text-neutral-400">{what}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </main>
  );
}
