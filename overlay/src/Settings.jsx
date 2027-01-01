import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { AudioLines, Camera, Check, Download, Ear, ExternalLink, Eye, FileText, FolderOpen, Gauge, HardDrive, KeyRound, Loader2, Lock, Map as MapIcon, Play, Power,
  RefreshCw, RotateCcw, ScanFace, Send, Share2, Sparkles, Trash2, Zap } from "lucide-react";
import Logo from "./Logo.jsx";
import VoiceSetup from "./VoiceSetup.jsx";
import { Hero, ease } from "./Page.jsx";

// D85: Settings as pages. The rail says how each one stands now; each page opens with the setting
// as a sentence, then its rows. Everything applies at once unless the restart bar says otherwise.
const bridge = window.jimmy;
const GB = 1e9;
const size = (b) => (b >= GB ? `${(b / GB).toFixed(b >= 10 * GB ? 0 : 1)} GB` : `${Math.max(0, Math.round(b / 1e6))} MB`);
const PARTS = [["captures", "Captures", "#38bdf8"], ["thumbnails", "Screenshots", "#818cf8"], ["models", "Models", "#34d399"],
  ["runtime", "Jimmy's Python", "#fbbf24"], ["memory", "Memory", "#f472b6"], ["cache", "Downloads cache", "#a3a3a3"], ["logs", "Logs", "#737373"]];
const ago = (ms) => {
  const m = Math.round((Date.now() - ms) / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
};
const PROFILES = [["lite", "Lite", Gauge, "Lighter speech on the processor, no webcam"],
  ["balanced", "Balanced", Sparkles, "Best speech, on the GPU if there is one"], ["full", "Full", Zap, "Adds local AI: search by meaning"]];
const BRAINS = [["gemini", "Gemini", "Google's free tier. Google may review free-tier questions.", "https://aistudio.google.com/apikey"],
  ["groq", "Groq", "Free and the quickest, about 50 steps a day with each model. It may keep logs for up to 30 days.", "https://console.groq.com/keys"],
  ["nvidia", "NVIDIA", "Free. Its models come and go, and are slow at busy times.", "https://build.nvidia.com/settings/api-keys"],
  ["openrouter", "OpenRouter", "Free models only, 50 requests a day. Their hosts may keep what you send.", "https://openrouter.ai/settings/keys"],
  ["openai", "OpenAI", "Paid, billed to your OpenAI account, so I use it only if you say so.", "https://platform.openai.com/api-keys"]];
const brainName = (id) => (BRAINS.find((b) => b[0] === id) || [0, "NVIDIA"])[1];
const DAYS = [[7, "7 days"], [14, "14"], [30, "30"], [90, "90"], [365, "1 year"], [0, "Always"]];
const CURTAIN = [[90, "1½ min"], [300, "5 min"], [600, "10"], [1800, "30"], [0, "Never"]];
const CAPS = [[5, "5 GB"], [10, "10"], [20, "20"], [50, "50"], [100, "100"], [200, "200"], [0, "No limit"]];

function Row({ label, hint, children, off }) {
  return (
    <div className={`row ${off ? "opacity-45" : ""}`}>
      <div className="min-w-0">
        <div className="text-[13.5px] text-neutral-100">{label}</div>
        {hint && <div className="mt-0.5 max-w-[58ch] text-[12px] leading-snug text-neutral-500">{hint}</div>}
      </div>
      <div className="flex shrink-0 items-center gap-2">{children}</div>
    </div>
  );
}

// A switch row: the whole row is the label (a real checkbox underneath).
function Toggle({ label, hint, checked, onChange, disabled }) {
  return (
    <label className={`block ${disabled ? "" : "cursor-pointer"}`}>
      <Row label={label} hint={hint} off={disabled}>
        <input type="checkbox" role="switch" className="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      </Row>
    </label>
  );
}

function Picks({ label, options, value, onPick }) {
  const all = options.some(([v]) => v === value) ? options : [[value, `${value}`], ...options];
  return (
    <div role="radiogroup" aria-label={label} className="picks">
      {all.map(([v, t]) => <button key={v} type="button" role="radio" aria-checked={v === value} className="pick" onClick={() => v !== value && onPick(v)}>{t}</button>)}
    </div>
  );
}

const Title = ({ children }) => <h2 className="label mb-1 mt-8">{children}</h2>;

// D88: who I'd ask right now, best first, from what each one did lately. The local model is last.
function Order({ brain, reload }) {
  const list = brain.order || [];
  return (<>
    <div className="mb-1 mt-8 flex items-center justify-between"><h2 className="label">Who I ask, in this order</h2>
      <button type="button" disabled={brain.checking} onClick={reload} className="btn btn-ghost px-2.5 py-1 text-[12.5px]">
        <RefreshCw size={12} className={brain.checking ? "animate-spin" : ""} /> {brain.checking ? "Checking" : "Check again"}</button></div>
    {list.map((m, i) => (
      <div key={m.provider + m.model} className="row-line flex items-baseline gap-3 py-2 text-[13px]">
        <span className="w-4 text-right tabular-nums text-neutral-500">{i + 1}</span>
        <span className={`min-w-0 truncate ${i ? "text-neutral-300" : "font-medium text-neutral-50"}`}>{(m.provider === "local" && brain.offline?.using && brain.offline.name) || m.model.replace(/^.*\//, "")}</span>
        <span className="text-[12px] text-neutral-500">{m.provider === "local" ? "on this PC" : brainName(m.provider)}</span>
        <span className="ml-auto text-[12px] tabular-nums text-neutral-400">{m.secs ? `${m.secs.toFixed(1)} s` : m.provider === "local" ? "if nobody else answers" : "not timed yet"}</span>
      </div>))}
    {!list.length && <p className="py-2 text-[13px] text-amber-200">Nobody can answer right now.</p>}
    <p className="mt-3 text-[12px] leading-relaxed text-neutral-500">I look for new models once a day, time each one, and rest any that fails. If one is slow, I ask the next as well and take whichever answers first.</p>
  </>);
}

// One provider's key. The page never gets a key back: only whether there is one, and where it lives.
function KeyRow({ id, name, hint, url, where, role, onSave, action }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = async (v) => {
    setBusy(true);
    setError("");
    const r = (await onSave(id, v)) || { error: "Jimmy didn't answer" };
    setBusy(false);
    if (r.error) return setError(r.error);
    setValue("");
    setOpen(false);
  };
  return (
    <div className="row-line">
      <Row label={<span className="flex items-center gap-2">{name}{role && <span className="rounded-full bg-white/[0.07] px-2 py-px text-[11px] text-neutral-300">{role}</span>}</span>} hint={hint}>
        <span className={`mr-1 flex items-center gap-1.5 text-[12px] ${where ? "text-emerald-300/90" : "text-neutral-500"}`}
          title={where === "windows" ? "It's one of your Windows environment variables. A key saved here is used instead." : where ? "Encrypted; only your Windows account can read it." : ""}>
          <span className={`size-1.5 rounded-full ${where ? "bg-emerald-400" : "bg-neutral-600"}`} />
          {where === "windows" ? "Set in Windows" : where ? "Key saved" : "No key"}
        </span>
        {action}
        <button type="button" className="btn px-3 py-1.5 text-[12.5px]" aria-expanded={open} onClick={() => { setOpen((o) => !o); setError(""); setValue(""); }}>
          {open ? "Cancel" : where ? "Replace" : "Add key"}</button>
        {where === "jimmy" && !open && (
          <button type="button" className="btn btn-ghost p-1.5" aria-label={`Remove the ${name} key`} title="Remove" disabled={busy} onClick={() => save("")}><Trash2 size={13} /></button>
        )}
      </Row>
      <AnimatePresence initial={false}>
        {open && (
          <motion.form initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.18, ease }}
            className="overflow-hidden" onSubmit={(e) => { e.preventDefault(); if (value.trim()) save(value); }}>
            <div className="flex items-center gap-2 px-0.5 pb-4 pt-0.5">
              <input autoFocus type="password" autoComplete="off" spellCheck={false} className="field flex-1" value={value} aria-label={`${name} key`}
                placeholder={`Paste your ${name} key`} onChange={(e) => { setValue(e.target.value); setError(""); }} />
              <button type="submit" disabled={busy || !value.trim()} className="btn btn-primary px-3.5 py-1.5 text-[12.5px] font-medium">
                {busy ? <><Loader2 size={13} className="animate-spin" /> Checking</> : "Check and save"}</button>
              <button type="button" className="btn btn-ghost py-1.5 text-[12.5px]" onClick={() => bridge?.openUrl(url)}>Get a key <ExternalLink size={12} /></button>
            </div>
          </motion.form>
        )}
      </AnimatePresence>
      {error && <div role="alert" className="pb-3 text-[12.5px] text-amber-200">{error}</div>}
    </div>
  );
}

// D86: the microphone, what I last heard, and the speech model with its updates.
// D100: the model that answers when no online one can. Offered, never fetched by itself: 1.6 GB.
function Offline({ it, reload }) {
  const job = it.job && !it.job.error ? it.job : null;
  const share = job?.total ? Math.min(1, job.done / job.total) : 0;
  return (<>
    <Title>When nobody online answers</Title>
    <Row label={it.name} hint={job ? (share < 1 ? `Downloading, ${size(job.done)} of ${size(job.total || it.bytes)}` : "Trying it out")
      : it.job?.error ? <span role="alert" className="text-amber-200">{it.job.error}.</span> : it.about}>
      {job ? <Loader2 size={14} className="animate-spin text-neutral-400" />
        : it.using ? <span className="text-[12px] text-neutral-500">In use, on this PC</span>
          : <button type="button" onClick={() => bridge?.api("settings_brain", { op: "offline" }).then(reload)} className="btn px-3 py-1.5 text-[12.5px]"><Download size={13} /> Download, {size(it.bytes)}</button>}
    </Row>
    {job && <div className="mb-3 h-[3px] overflow-hidden rounded-full bg-white/[0.07]"><div className="h-full w-full origin-left rounded-full bg-sky-400 transition-transform duration-500" style={{ transform: `scaleX(${share})` }} /></div>}
  </>);
}

function Hearing({ tint, say, setupNow }) {
  const [setup, setSetup] = useState(!!setupNow);
  const [h, setH] = useState(null);
  const [busy, setBusy] = useState("");
  const load = useCallback(() => bridge?.get("settings_hearing").then((r) => r && setH(r)).catch(() => {}), []);
  useEffect(() => { load(); const t = setInterval(load, 2000); return () => clearInterval(t); }, [load]);
  if (!h) return <div className="flex items-center gap-2 py-6 text-[12.5px] text-neutral-500"><Loader2 size={13} className="animate-spin" /> One moment</div>;
  const job = h.job && !h.job.error ? h.job : null;
  const using = h.models.find((m) => m.using);
  const pickMic = async (mic) => {
    const r = await bridge?.api("settings", { changes: { mic_device: mic } }).catch(() => null);
    say(r?.settings ? "Listening there now" : "Not saved: Jimmy didn't answer.", !r?.settings);
    load();
  };
  const model = async (op, id) => {
    setBusy(op);
    const r = await bridge?.api("settings_model", { op, id }).catch(() => null);
    setBusy("");
    if (!r || r.error) return say(r?.error || "Jimmy didn't answer.", true);
    if (op === "check") say(r.models.some((m) => m.update) ? "There's a newer one" : "You have the newest");
    load();
  };
  const known = !!h.profile?.at;
  const missed = h.last?.why && !h.deaf ? h.last : null;
  return (<>
    <AnimatePresence>{setup && <VoiceSetup key="setup" onClose={() => { setSetup(false); load(); }} />}</AnimatePresence>
    <Hero tint={tint} sub="Speech becomes text on this PC. The sound itself is never kept or sent.">
      {h.deaf ? <>I can&rsquo;t hear you: <b>{h.deaf}</b>.</> : <>I hear you with <b>{using?.name || "Whisper"}</b>.</>}</Hero>
    <Row label="Microphone" hint="Windows' own choice follows your headset when you plug it in.">
      <select aria-label="Microphone" className="field max-w-[290px]" value={h.mic} onChange={(e) => pickMic(e.target.value)}>
        <option value="">Windows&rsquo; choice{h.default_mic ? `: ${h.default_mic}` : ""}</option>
        {h.mic && !h.mics.includes(h.mic) && <option value={h.mic}>{h.mic} (not connected)</option>}
        {h.mics.map((m) => <option key={m} value={m}>{m}</option>)}
      </select>
    </Row>
    <Row label="Your voice" hint={known ? `Learned on this microphone${h.profile.words?.[1] ? `: ${h.profile.words[0]} of ${h.profile.words[1]} words right` : ""}. Each microphone has its own profile.`
      : "I don't know you on this microphone yet. Read a few words aloud, about 30 seconds, and I adjust to it."}>
      <button type="button" disabled={!h.using} onClick={() => setSetup(true)} className={`btn px-3.5 py-1.5 text-[12.5px] ${known ? "" : "btn-primary font-medium"}`}>{known ? "Set up again" : "Set up my voice"}</button>
    </Row>
    <Row label="Last heard" hint={h.heard ? <span className="text-[13px] text-neutral-300">&ldquo;{h.heard.text}&rdquo;</span> : "Say something, and it appears here."}>
      {h.heard && <span className="text-[12px] tabular-nums text-neutral-500">{ago(h.heard.at)}</span>}
    </Row>
    {missed && <p className="-mt-1 pb-2 text-[12.5px] text-neutral-500">After that I heard a sound and left it out: {missed.why}.</p>}
    {h.problem && <div role="alert" className="py-2 text-[12.5px] text-amber-200">Something went wrong: {h.problem}</div>}
    <div className="mb-1 mt-8 flex items-center justify-between">
      <h2 className="label">Speech model</h2>
      <button type="button" disabled={!!busy} onClick={() => model("check")} className="btn btn-ghost px-2.5 py-1 text-[12.5px]"><RefreshCw size={12} className={busy === "check" ? "animate-spin" : ""} /> Check for updates</button>
    </div>
    {h.models.map((m) => {
      const mine = job?.id === m.id;
      const share = mine && job.total ? Math.min(1, job.done / job.total) : 0;
      return (
        <div key={m.id} className="row-line">
          <Row label={<span className="flex items-center gap-2">{m.name}{m.using && <span className="rounded-full bg-white/[0.07] px-2 py-px text-[11px] text-neutral-300">In use{h.device === "cuda" ? ", on the GPU" : ""}</span>}</span>}
            hint={mine ? (share < 1 ? `Downloading, ${size(job.done)} of ${size(job.total)}` : "Trying it out") : h.job?.id === m.id && h.job.error ? <span className="text-amber-200">{h.job.error}.</span> : m.about}>
            {mine ? <Loader2 size={14} className="animate-spin text-neutral-400" />
              : m.update ? <button type="button" disabled={!!job} onClick={() => model("use", m.id)} className="btn btn-primary px-3.5 py-1.5 text-[12.5px] font-medium"><Download size={13} /> Update</button>
                : m.using ? <span className="text-[12px] text-neutral-500">Up to date</span>
                  : <button type="button" disabled={!!job} onClick={() => model("use", m.id)} className="btn px-3 py-1.5 text-[12.5px]">{m.installed ? "Use it" : `Download, ${size(m.bytes)}`}</button>}
          </Row>
          {mine && <div className="mb-3 h-[3px] overflow-hidden rounded-full bg-white/[0.07]"><div className="h-full w-full origin-left rounded-full bg-sky-400 transition-transform duration-500" style={{ transform: `scaleX(${share})` }} /></div>}
        </div>
      );
    })}
    <p className="mt-4 text-[12px] text-neutral-500">Only versions tested with Jimmy are offered. The old one stays until the new one works.</p>
  </>);
}

function Voices({ st, onPick, reload }) {
  const [list, setList] = useState(null);
  useEffect(() => {
    let live = true;
    bridge?.get("settings_voices").then((r) => { if (live) setList(r || { voices: [] }); }).catch(() => live && setList({ voices: [], error: "Jimmy didn't answer" }));
    return () => { live = false; };
  }, [reload]);
  if (!list) return <div className="flex items-center gap-2 py-4 text-[12.5px] text-neutral-500"><Loader2 size={13} className="animate-spin" /> Asking ElevenLabs for your voices</div>;
  if (list.error) return <div className="py-3 text-[12.5px] text-amber-200">Can't list your voices: {list.error}.</div>;
  return (
    <div role="radiogroup" aria-label="Voice" className="mt-2 grid max-h-[236px] grid-cols-2 gap-1.5 overflow-y-auto pr-1">
      {list.voices.map((v) => {
        const on = v.id === st.eleven_voice;
        return (
          <button key={v.id} type="button" role="radio" aria-checked={on} onClick={() => onPick(v)}
            className={`pick flex items-center gap-2.5 !rounded-xl !px-3 !py-2 text-left ${on ? "" : "bg-white/[0.03]"}`}>
            <span className={`flex size-4 shrink-0 items-center justify-center rounded-full ${on ? "bg-teal-400 text-neutral-950" : "bg-white/[0.08]"}`}>{on && <Check size={11} strokeWidth={3} />}</span>
            <span className="min-w-0">
              <span className="block truncate text-[13px] text-neutral-100">{v.name}{v.mine && <span className="ml-1.5 text-[11px] text-teal-300/90">yours</span>}</span>
              <span className="block truncate text-[11.5px] text-neutral-500">{v.about}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

const RAIL = [["start", "Start and updates", Power, "#38bdf8"], ["brain", "Brain", KeyRound, "#a5b4fc"], ["hearing", "Hearing", Ear, "#38bdf8"],
  ["voice", "Voice", AudioLines, "#2dd4bf"],  ["map", "Map", MapIcon, "#fb923c"], ["camera", "Camera", Camera, "#34d399"], ["storage", "Storage", HardDrive, "#c4b5fd"], ["power", "Performance", Gauge, "#fbbf24"],
  ["share", "Sharing", Share2, "#f9a8d4"]];

export default function Settings({ open = "", onNews }) {
  const [s, setS] = useState(null);
  const [page, setPage] = useState(() => (open === "voicesetup" ? "hearing" : open) || new URLSearchParams(location.hash.split("?")[1] || "").get("page") || "start");
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState(null);      // { text, bad }
  const [restart, setRestart] = useState("");  // "" | "needed" | "going"
  const [less, setLess] = useState(null);      // a smaller limit, waiting for a yes: it deletes
  const [login, setLogin] = useState(null);
  const [last, setLast] = useState({});        // 1.0.10: what was sent, and when
  const [upd, setUpd] = useState(null);
  const noteTimer = useRef(0);

  const say = useCallback((text, bad = false) => {
    clearTimeout(noteTimer.current);
    setNote({ text, bad });
    noteTimer.current = setTimeout(() => setNote(null), bad ? 9000 : 3500);
  }, []);
  const load = useCallback(() => bridge?.get("storage").then((r) => setS(r || { error: true })).catch(() => setS({ error: true })), []);
  useEffect(() => {
    load();
    bridge?.loginItem().then(setLogin);
    bridge?.statsLast?.().then((l) => setLast(l || {}));
    bridge?.updateState?.().then((u) => { if (u) setUpd(u); }).catch(() => {});
    return bridge?.onEvent?.((ev) => {
      if (ev.type === "update") setUpd(ev);
    });
  }, [load]);

  const send = async (withReport) => {
    setBusy(withReport ? "report" : "stats");
    const r = (await bridge?.statsSend?.(withReport)) || { error: "not available here" };
    setBusy("");
    bridge?.statsLast?.().then((l) => setLast(l || {}));
    const failed = r.error || (withReport && r.report !== "sent");
    say(failed ? `Not sent: ${r.error || r.report.replace(/^not sent: /, "")}${r.report_file ? ". The report is saved in its folder (now open)." : ""}`
      : withReport ? `Report sent; numbers for ${r.days} day(s) sent.` : `Sent the numbers for ${r.days} day(s).`, !!failed);
    if (failed && r.report_file) bridge?.openData(r.report_file.replace(/[\\/][^\\/]+$/, ""));
  };
  const loadBrain = useCallback(() => bridge?.get("settings_brain").then((b) => b?.order && setS((x) => (x && !x.error ? { ...x, brain: b } : x))).catch(() => {}), []);
  useEffect(() => {                                  // D88: a check takes a while; its results come in as they do
    if (page !== "brain") return;
    loadBrain();
    const t = setInterval(loadBrain, 3000);
    return () => clearInterval(t);
  }, [page, loadBrain]);
  const change = async (changes) => {
    let r;
    try { r = await bridge?.api("settings", { changes }); } catch { r = null; }
    if (!r?.settings) return say("Not saved: Jimmy didn't answer.", true);
    setS((x) => ({ ...x, settings: r.settings, bytes: r.usage?.bytes || x.bytes }));
    if (r.restart) setRestart("needed");
    else say("Saved");
    return r;
  };
  const limit = (changes, smaller, text) => (smaller ? setLess({ changes, text }) : change(changes));
  const clear = async (what) => {
    setBusy(what);
    const r = await bridge?.api("storage_clear", { what });
    setBusy("");
    if (r?.usage) setS((x) => ({ ...x, bytes: r.usage.bytes }));
    say(r?.freed !== undefined ? `Freed ${size(r.freed)}` : "Nothing was cleared", r?.freed === undefined);
  };
  const saveKey = async (name, value) => {
    let r;
    try { r = await bridge?.api("settings_key", { name, value }); } catch { r = null; }
    if (!r) return null;
    if (r.keys) setS((x) => ({ ...x, keys: r.keys, voice_error: "" }));
    if (r.error) return r;
    say(value ? r.note || "Key saved and in use" : "Key removed", !!r.note);
    if (name === "elevenlabs" && value) {      // a key is a wish to hear it: your own "Jimmy" voice first, else one you made
      const { voices = [] } = (await bridge?.get("settings_voices").catch(() => null)) || {};
      const v = voices.find((x) => /^jimmy/i.test(x.name)) || voices.find((x) => x.mine) || voices[0];
      const st = s.settings;
      await change({ voice: "elevenlabs", ...(v && !st.eleven_voice ? { eleven_voice: v.id, eleven_voice_name: v.name } : {}) });
    }
    if (name === "elevenlabs" && !value && !r.keys?.elevenlabs) await change({ voice: "sapi" });
    return r;
  };
  const hear = async () => {
    setBusy("voice");
    let r;
    try { r = await bridge?.api("settings_try_voice", {}); } catch { r = { error: "Jimmy didn't answer" }; }
    setS((x) => ({ ...x, voice_error: r?.error || "" }));
    setTimeout(() => setBusy(""), r?.error ? 0 : 4500);
  };
  const restartNow = async () => {
    setRestart("going");
    const r = await bridge?.api("settings_restart", {}).catch(() => ({}));
    if (r?.error) { setRestart("needed"); say(`Not restarted: ${r.error}.`, true); }
  };

  if (!s) return <div className="flex flex-1 items-center justify-center text-neutral-500"><Loader2 className="animate-spin" size={18} /></div>;
  if (s.error) return <div className="p-8 text-[13px] text-neutral-500">Settings need Jimmy running.</div>;
  const st = s.settings || {}, keys = s.keys || {}, brain = s.brain || {};
  const best = (brain.order || [])[0];
  const thinking = !!best;
  const unused = st.brains_off || [];
  const uses = (id) => !!keys[id] && (id === "openai" ? st.provider === "openai" : !unused.includes(id));
  const setUse = (id, on) => change(id === "openai" ? { provider: on ? "openai" : "" } : { brains_off: on ? unused.filter((x) => x !== id) : [...unused, id] }).then(loadBrain);
  const cloudVoice = st.voice === "elevenlabs";
  const voiceName = cloudVoice ? st.eleven_voice_name || "George" : "Windows' voice";
  const parts = PARTS.filter(([k]) => s.bytes[k] > 0);
  const total = parts.reduce((a, [k]) => a + s.bytes[k], 0) || 1;
  const keep = st.retention_days === 365 ? "a year" : `${st.retention_days} days`;
  const ph = upd?.phase || "idle";
  const canCheck = !["dev", "off", "downloading", "installing", "checking"].includes(ph);
  const updLabel = {
    idle: "Not checked yet", checking: "Checking for updates", uptodate: "Up to date",
    downloading: `Downloading ${upd?.latest || ""}, ${Math.round((upd?.progress || 0) * 100)}%`, ready: `${upd?.latest || "An update"} is ready to install`,
    installing: `Installing ${upd?.latest || ""}`, error: upd?.error ? `Couldn't check: ${upd.error}` : "Couldn't check for updates",
    off: "Automatic updates are off", dev: "Development copy",
  }[ph] || ph;
  const now = {
    start: login === null ? `v${upd?.version || "?"}` : login ? "With Windows" : "By hand",
    brain: thinking ? (best.provider === "local" ? "On this PC" : brainName(best.provider)) : "No key", voice: cloudVoice ? voiceName : "Windows", map: keys.tomtom ? "With TomTom" : "No key needed",
    hearing: st.mic_device ? st.mic_device.replace(/\s*\(.*/, "") : "Windows' microphone", camera: !st.webcam ? "Off" : st.camera_mode === "always" ? "Always" : "When away", storage: size(s.bytes.total),
    power: (PROFILES.find(([k]) => k === st.profile) || PROFILES[1])[1], share: st.share_stats ? "Numbers" : "Nothing",
  };
  const tint = RAIL.find(([k]) => k === page)?.[3] || "#38bdf8";

  const pages = {
    start: () => (<>
      <Hero tint={tint} figure={<Logo size={92} mood="idle" glow={false} />}
        sub={login === false ? "Open me from the Start menu when you want me." : "Quietly, without a window. Say my name when you need something."}>
        {login === false ? <>I start <b>when you open me</b>.</> : <>I start <b>with Windows</b>.</>}</Hero>
      {login !== null && (
        <Toggle label="Start with Windows" hint="Also in Windows' own Startup apps list; turning it off there works too." checked={!!login}
          onChange={async (on) => {
            const got = await bridge?.loginItem(on);
            setLogin(got);
            say(got === on ? (on ? "I'll start with Windows" : "I won't start with Windows") : "Windows didn't accept that. Its Startup apps settings may be managed.", got !== on);
          }} />
      )}
      <Toggle label="Update automatically" hint="New versions come from GitHub, are verified, and install the next time I start." checked={st.auto_update !== false} onChange={(on) => change({ auto_update: on })} />
      <Row label={<span className={ph === "ready" ? "text-sky-200" : ph === "error" ? "text-amber-200" : ""}>{updLabel}</span>}
        hint={<><button type="button" onClick={onNews} title="What's new" className="rounded text-neutral-300 underline decoration-white/20 underline-offset-[3px] hover:text-neutral-50 hover:decoration-white/60">Version {upd?.version || "?"}</button>{upd?.checked ? `. Last checked ${ago(upd.checked)}` : ""}</>}>
        {ph === "ready" && <button type="button" onClick={() => bridge?.updateNow?.()} className="btn btn-primary px-3.5 py-1.5 text-[12.5px] font-medium"><Download size={13} /> Update now</button>}
        {["checking", "installing", "downloading"].includes(ph) && <RefreshCw size={14} className="animate-spin text-neutral-400" />}
        {canCheck && ph !== "ready" && <button type="button" onClick={() => bridge?.updateCheck?.()} className="btn px-3 py-1.5 text-[12.5px]">Check now</button>}
      </Row>
      {s.installed && (
        <Row label="Run setup again" hint="Change where I keep things, or repair an install.">
          <button type="button" onClick={() => bridge?.runSetup()} className="btn px-3 py-1.5 text-[12.5px]"><RotateCcw size={13} /> Open setup</button>
        </Row>
      )}
    </>),
    brain: () => (<>
      <Hero tint={tint} sub={thinking ? "Only your question and the few lines it needs leave this PC. Keys are encrypted for your Windows account and never shown again."
        : "I still capture and search without a key, but I can't explain what I find. Add one below; all but OpenAI are free."}>
        {thinking ? <>I pick <b>whoever answers best</b>.</> : <>I have <b>no key</b> to think with.</>}</Hero>
      {BRAINS.map(([id, name, hint, url]) => (
        <KeyRow key={id} id={id} name={name} hint={hint} url={url} where={keys[id]} onSave={saveKey}
          role={brain.refused?.[id] ? "Key refused" : keys[id] && !uses(id) ? "Not used" : ""}
          action={keys[id] && <button type="button" className="btn btn-ghost px-2.5 py-1.5 text-[12.5px]" onClick={() => setUse(id, !uses(id))}>{uses(id) ? "Don't use" : "Use it"}</button>} />
      ))}
      <Order brain={brain} reload={() => bridge?.api("settings_brain", {}).then(loadBrain)} />
      {brain.offline && <Offline it={brain.offline} reload={loadBrain} />}
    </>),
    voice: () => (<>
      <Hero tint={tint} figure={<Logo size={92} mood={busy === "voice" ? "working" : "idle"} glow={false} />}
        sub={cloudVoice ? "Each sentence I say goes to ElevenLabs and comes back as sound. If it can't, Windows' voice says it instead." : "Built into Windows, and nothing leaves this PC. ElevenLabs sounds far better."}>
        {cloudVoice ? "I speak as" : "I speak with"} <b>{voiceName}</b>.</Hero>
      <Row label="Voice" hint="Louder, softer or mute: just say so.">
        <Picks label="Voice engine" value={cloudVoice ? "elevenlabs" : "sapi"} options={[["sapi", "Windows"], ["elevenlabs", "ElevenLabs"]]}
          onPick={(v) => (v === "elevenlabs" && !keys.elevenlabs ? say("Add your ElevenLabs key first, just below.", true) : change({ voice: v }))} />
        <button type="button" disabled={busy === "voice"} onClick={hear} className="btn btn-primary px-3.5 py-1.5 text-[12.5px] font-medium"><Play size={12} fill="currentColor" /> Hear it</button>
      </Row>
      {s.voice_error && cloudVoice && <div role="alert" className="pb-3 text-[12.5px] text-amber-200">Using Windows&rsquo; voice for now: {s.voice_error}.</div>}
      <KeyRow id="elevenlabs" name="ElevenLabs" hint="Your own account; it has a free tier. The key starts with sk_ and needs Text to Speech, and Voices (read)."
        url="https://elevenlabs.io/app/developers/api-keys" where={keys.elevenlabs} onSave={saveKey} />
      {cloudVoice && keys.elevenlabs && (<>
        <Title>Your voices</Title>
        <Voices st={st} reload={keys.elevenlabs} onPick={(v) => change({ eleven_voice: v.id, eleven_voice_name: v.name }).then(hear)} />
      </>)}
    </>),
    map: () => (<>
      <Hero tint={tint} sub="Nothing here needs an account. Ask &ldquo;how long with traffic&rdquo; and I open Google Maps in your browser and read you its time.">
        {keys.tomtom ? <>My routes know the <b>traffic</b>.</> : <>I read the <b>traffic</b> from Google Maps.</>}</Hero>
      <KeyRow id="tomtom" name="TomTom" hint="Optional, your own free account. With it, no browser opens: times by car include the queues now, and trips the usual ones at that hour."
        url="https://developer.tomtom.com/user/register" where={keys.tomtom} onSave={saveKey} />
      <Row label="Where home is" hint="Say “my home is …” with your area and city. Encrypted, on this PC.">
        <button type="button" className="btn px-3 py-1.5 text-[12.5px]" onClick={() => bridge?.openTimeline("map")}>Open the map</button>
      </Row>
    </>),
    hearing: () => <Hearing tint={tint} say={say} setupNow={open === "voicesetup"} />,
    camera: () => (<>
      <Hero tint={tint} sub="For the privacy curtain: I notice when you leave, or when someone else sits down. No picture is ever kept.">
        {!st.webcam ? <>My eyes are <b>closed</b>.</> : st.camera_mode === "always" ? <>I <b>keep watch</b> while I run.</> : <>I look only <b>when you&rsquo;re away</b>.</>}</Hero>
      <Toggle checked={!!st.webcam} onChange={(on) => change({ webcam: on })} label="Use the camera" hint="Off means nothing watches, and the curtain only comes down when you ask." />
      <Toggle checked={st.camera_mode !== "always"} disabled={!st.webcam} onChange={(on) => change({ camera_mode: on ? "idle" : "always" })}
        label="Only when I'm away from the keyboard" hint="While you type or move the mouse it stays off. Before the curtain I look for a few seconds, then let go." />
      <Row label="Curtain after" hint={st.curtain_after_s ? "With no mouse or keyboard for this long, and nobody in the picture." : "It comes down only when you ask: Ctrl+Alt+L."} off={!st.webcam}>
        <Picks label="Curtain after" options={CURTAIN} value={st.curtain_after_s ?? 300} onPick={(v) => change({ curtain_after_s: v })} />
      </Row>
      <Toggle checked={!!st.curtain_check_first} disabled={!st.webcam || !st.curtain_after_s} onChange={(on) => change({ curtain_check_first: on })}
        label="See my face before it lifts" hint="Off: it lifts as soon as you touch the mouse or a key, and comes back if I see someone else." />
      <Row label="Know my face" hint="So I can tell you from someone else at your screen. One encrypted template, on this PC." off={!st.webcam}>
        <button type="button" disabled={!st.webcam} onClick={() => { bridge?.api("ask", { q: "remember my face" }); say("Look at the screen: it's starting"); }} className="btn px-3 py-1.5 text-[12.5px]"><ScanFace size={13} /> Remember it</button>
      </Row>
      <Row label="Eye contact" hint="Look at the screen and ask without my name. Takes a short calibration." off={!st.webcam}>
        <button type="button" disabled={!st.webcam} onClick={() => { bridge?.api("ask", { q: "eye calibration" }); say("Look at the screen: it's starting"); }} className="btn px-3 py-1.5 text-[12.5px]"><Eye size={13} /> Calibrate</button>
      </Row>
    </>),
    storage: () => (<>
      <Hero tint={tint} sub="When a limit is reached the oldest days go first. Today is always kept.">
        I remember {st.retention_days ? <b>{keep}</b> : <b>everything</b>}{st.storage_cap_gb ? <>, in up to <b>{st.storage_cap_gb} GB</b>.</> : "."}</Hero>
      <div className="flex h-2 gap-[2px] overflow-hidden rounded-full">
        {parts.map(([k, , c], i) => (
          <motion.div key={k} className="h-full origin-left" style={{ background: c, width: `${(100 * s.bytes[k]) / total}%` }} initial={{ scaleX: 0 }} animate={{ scaleX: 1 }} transition={{ delay: i * 0.04, duration: 0.3, ease }} />
        ))}
      </div>
      <div className="mb-5 mt-3 flex flex-wrap gap-x-5 gap-y-1.5">
        {parts.map(([k, label, c]) => (
          <span key={k} className="flex items-center gap-1.5 text-[12px] text-neutral-400"><span className="size-1.5 rounded-full" style={{ background: c }} />{label} <span className="tabular-nums text-neutral-200">{size(s.bytes[k])}</span></span>
        ))}
      </div>
      <Row label="Keep captures for">
        <Picks label="Keep captures for" options={DAYS} value={st.retention_days}
          onPick={(v) => limit({ retention_days: v }, v && (!st.retention_days || v < st.retention_days), `Captures older than ${v} days will be deleted for good.`)} />
      </Row>
      <Row label="Never use more than">
        <Picks label="Never use more than" options={CAPS} value={st.storage_cap_gb}
          onPick={(v) => limit({ storage_cap_gb: v }, v && v * GB < s.bytes.total, `The oldest days will be deleted for good until I fit in ${v} GB.`)} />
      </Row>
      <AnimatePresence>
        {less && (
          <motion.div role="alertdialog" aria-label="Delete older captures?" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}
            className="mb-3 flex items-center justify-between gap-4 rounded-xl bg-amber-400/[0.09] px-4 py-3 text-[13px] text-amber-100">
            {less.text}
            <span className="flex shrink-0 gap-2">
              <button type="button" className="btn px-3 py-1.5 text-[12.5px]" onClick={() => setLess(null)}>Keep them</button>
              <button type="button" className="btn bg-amber-400/90 px-3 py-1.5 text-[12.5px] font-medium !text-neutral-950 hover:!bg-amber-300" onClick={() => { change(less.changes); setLess(null); }}>Delete older</button>
            </span>
          </motion.div>
        )}
      </AnimatePresence>
      <Row label={<span className="break-all">{s.data_dir}</span>}
        hint={s.encrypted ? <span className="inline-flex items-center gap-1.5 text-emerald-300/90"><Lock size={12} /> Encrypted: only your Windows account can open it</span> : "Where everything I keep lives"}>
        <button type="button" onClick={() => bridge?.openData(s.data_dir)} className="btn px-3 py-1.5 text-[12.5px]"><FolderOpen size={13} /> Open</button>
      </Row>
      <Title>Clean up</Title>
      {[["cache", "Downloads cache", "Installers and partial downloads"], ["logs", "Old logs", "Today's is kept"],
        ["index", "Meaning-search index", "Rebuilt while I run"]].map(([k, label, t]) => (
        <Row key={k} label={label} hint={t}>
          <button type="button" onClick={() => clear(k)} disabled={!!busy} className="btn px-3 py-1.5 text-[12.5px]">{busy === k ? <Loader2 size={13} className="animate-spin" /> : null} Clear</button>
        </Row>
      ))}
      <p className="mt-4 text-[12px] text-neutral-500">To delete a stretch of time, say &ldquo;Jimmy, forget 1 to 15 September&rdquo;.</p>
    </>),
    power: () => (<>
      <Hero tint={tint} sub="How much of this PC I may use for listening and thinking.">I run <b>{now.power}</b>.</Hero>
      <div role="radiogroup" aria-label="Profile" className="mb-3 grid grid-cols-3 gap-2">
        {PROFILES.map(([k, label, Icon, t]) => {
          const on = st.profile === k;
          return (
            <button key={k} type="button" role="radio" aria-checked={on}
              onClick={() => !on && change({ profile: k, local_ai: k === "full", ...(k === "lite" ? { whisper_model: "small", whisper_device: "cpu", webcam: false } : { whisper_model: "", whisper_device: "" }) })}
              className={`rail flex flex-col rounded-2xl p-4 text-left transition-colors duration-150 ${on ? "bg-amber-300/[0.1]" : "bg-white/[0.035] hover:bg-white/[0.06]"}`}>
              <span className="flex h-5 w-full items-center justify-between"><Icon size={17} className={on ? "text-amber-300" : "text-neutral-500"} />{on && <Check size={14} className="text-amber-300" />}</span>
              <span className="mt-4 block text-[14px] font-medium text-neutral-100">{label}</span>
              <span className="mt-0.5 block text-[12px] leading-snug text-neutral-500">{t}</span>
            </button>
          );
        })}
      </div>
      <Toggle label="Local AI" hint="Card decisions and search by meaning, on this PC. Needs the Full setup's models." checked={!!st.local_ai} onChange={(on) => change({ local_ai: on })} />
      <Toggle label="Free GPU memory when I'm away" hint="Loads again when you're back." checked={st.gpu_release_away_s > 0} onChange={(on) => change({ gpu_release_away_s: on ? 600 : 0 })} />
    </>),
    share: () => (<>
      <Hero tint={tint} sub="Never what you said, what was on screen, window titles or your name.">I share {st.share_stats ? <b>a few numbers a day</b> : <b>nothing</b>} about how you use me.</Hero>
      <Toggle checked={!!st.share_stats} onChange={(on) => change({ share_stats: on })} label="Send a daily summary of numbers"
        hint="How many requests of each kind, how long they took, which failed, crashes. Off means I never connect for this." />
      <Row label="Send the numbers now" hint={<>{last.stats_at ? `Last sent ${ago(last.stats_at)} (${last.stats_days} day${last.stats_days === 1 ? "" : "s"})` : "Nothing sent yet"}
        {last.stats_error && last.stats_error_at > (last.stats_at || 0) ? `. Last try failed: ${last.stats_error}` : ""}</>}>
        <button type="button" onClick={() => bridge?.openData(`${s.data_dir}\\telemetry`)} className="btn btn-ghost px-3 py-1.5 text-[12.5px]">See what&rsquo;s sent</button>
        {/* the click is the consent: these work with the switch off too */}
        <button type="button" disabled={!!busy} onClick={() => send(false)} className="btn px-3 py-1.5 text-[12.5px]">{busy === "stats" ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />} Send now</button>
      </Row>
      <Row label="Send a diagnostic report" hint={<>This PC&rsquo;s details, my log and your last 80 requests to me: what you said to me and what I answered. Nothing from your screen or the room.
        {last.report_at ? ` Last sent ${ago(last.report_at)}.` : ""}{last.report_error && last.report_error_at > (last.report_at || 0) ? ` Last try failed: ${last.report_error}.` : ""}</>}>
        <button type="button" disabled={!!busy} onClick={() => send(true)} className="btn px-3 py-1.5 text-[12.5px]">{busy === "report" ? <Loader2 size={13} className="animate-spin" /> : <FileText size={13} />} Send report</button>
      </Row>
    </>),
  };

  return (
    <div className="flex min-w-0 flex-1">
      <nav aria-label="Settings" className="flex w-[232px] shrink-0 flex-col gap-0.5 overflow-y-auto bg-white/[0.018] px-3 py-5">
        {RAIL.map(([k, label, Icon, c]) => {
          const on = page === k;
          return (
            <button key={k} type="button" aria-current={on ? "page" : undefined} onClick={() => { setPage(k); setLess(null); setNote(null); }}
              className={`rail relative flex items-center gap-3 rounded-xl px-3 py-2 text-left transition-colors duration-150 ${on ? "" : "hover:bg-white/[0.04]"}`}>
              {on && <motion.span layoutId="rail" className="absolute inset-0 rounded-xl bg-white/[0.08]" transition={{ duration: 0.2, ease }} />}
              <Icon size={16} className="relative shrink-0" style={{ color: on ? c : "#737373" }} />
              <span className="relative min-w-0">
                <span className={`block text-[13px] ${on ? "text-neutral-50" : "text-neutral-300"}`}>{label}</span>
                <span className="block truncate text-[11.5px] text-neutral-500">{now[k]}</span>
              </span>
            </button>
          );
        })}
      </nav>
      <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
        <div data-scroll="settings" key={page} className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-10 py-6">
          <div className="mx-auto max-w-[720px] pb-16">{(pages[page] || pages.start)()}</div>
        </div>
        <AnimatePresence>
          {restart && (
            <motion.div key="restart" initial={{ y: 60, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 60, opacity: 0 }} transition={{ duration: 0.24, ease }}
              className="glass absolute inset-x-0 bottom-5 mx-auto flex w-fit items-center gap-4 rounded-full px-5 py-2 text-[13px] has-[button]:pr-2 text-neutral-200">
              {restart === "going" ? "Restarting. This window closes; I'll be back in a few seconds." : s.can_restart ? "Saved. This one needs a restart." : "Saved. It applies the next time Jimmy starts."}
              {s.can_restart && <button type="button" disabled={restart === "going"} onClick={restartNow} className="btn btn-primary px-3.5 py-1.5 text-[12.5px] font-medium">
                {restart === "going" ? <Loader2 size={13} className="animate-spin" /> : null} Restart Jimmy</button>}
            </motion.div>
          )}
          {note && !restart && (
            <motion.div key="note" role="status" initial={{ y: 20, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18, ease }}
              className={`glass absolute inset-x-0 bottom-5 mx-auto flex w-fit max-w-[80%] items-center gap-2 rounded-full px-4 py-2 text-[12.5px] ${note.bad ? "text-amber-200" : "text-neutral-100"}`}>
              {!note.bad && <Check size={13} className="text-emerald-300" />} {note.text}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
