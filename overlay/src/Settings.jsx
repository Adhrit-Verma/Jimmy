import { useCallback, useEffect, useState } from "react";
import { motion } from "motion/react";
import { Camera, CameraOff, Check, Download, Eye, FileText, FolderOpen, Gauge, HardDrive, Lock, Loader2, Power, RefreshCw, RotateCcw, ScanFace, Send, Sparkles, Trash2, Zap } from "lucide-react";

// D60: Settings → Storage & performance, in the timeline window. What Jimmy uses, the
// limits (applied at once), the profile (at the next start), the caches, start with Windows.
const bridge = window.jimmy;
const GB = 1e9;
const size = (b) => (b >= GB ? `${(b / GB).toFixed(b >= 10 * GB ? 0 : 1)} GB` : `${Math.max(0, Math.round(b / 1e6))} MB`);
const card = "rounded-2xl bg-white/[0.035] p-5";   // 1.0.7: a tone lighter, no outline
const PARTS = [["captures", "Captures", "#38bdf8"], ["thumbnails", "Screenshots", "#818cf8"], ["models", "Models", "#34d399"],
  ["runtime", "Jimmy's Python", "#fbbf24"], ["memory", "Memory", "#f472b6"], ["cache", "Downloads cache", "#a3a3a3"], ["logs", "Logs", "#737373"]];
const ago = (ms) => {
  const m = Math.round((Date.now() - ms) / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
};
const PROFILES = [["lite", "Lite", Gauge, "Lighter speech on the processor, no webcam"],
  ["balanced", "Balanced", Sparkles, "Best speech, GPU if there is one"], ["full", "Full", Zap, "+ local AI: recall by meaning"]];

// 1.0.7: a switch row (index.css `.switch`, a real checkbox underneath).
function Toggle({ label, hint, checked, onChange, disabled }) {
  return (
    <label className={`flex items-start gap-3 text-[13px] ${disabled ? "opacity-45" : "cursor-pointer"}`}>
      <input type="checkbox" role="switch" className="switch mt-px" checked={checked} disabled={disabled}
        onChange={(e) => onChange(e.target.checked)} />
      <span className="min-w-0">
        <span className="flex items-center gap-1.5 text-neutral-200">{label}</span>
        {hint && <span className="mt-0.5 block text-[12px] leading-snug text-neutral-500">{hint}</span>}
      </span>
    </label>
  );
}

function Section({ title, children, right }) {
  return (
    <section className={card}>
      <div className="mb-4 flex items-center justify-between"><h2 className="text-[13px] font-medium uppercase tracking-wider text-neutral-400">{title}</h2>{right}</div>
      {children}
    </section>
  );
}

export default function Settings() {
  const [s, setS] = useState(null);
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState("");
  const [login, setLogin] = useState(null);
  const [last, setLast] = useState({});        // 1.0.10: what was sent, and when
  const [sending, setSending] = useState("");
  const [upd, setUpd] = useState(null);

  const load = useCallback(() => bridge?.get("storage").then(setS).catch(() => setS({ error: true })), []);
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
    setSending(withReport ? "report" : "stats");
    const r = (await bridge?.statsSend?.(withReport)) || { error: "not available here" };
    setSending("");
    bridge?.statsLast?.().then((l) => setLast(l || {}));
    const failed = r.error || (withReport && r.report !== "sent");
    setNote(failed ? `Not sent: ${r.error || r.report.replace(/^not sent: /, "")}${r.report_file ? ". The report is saved in its folder (now open)." : ""}`
      : withReport ? `Report sent; numbers for ${r.days} day(s) sent.` : `Sent the numbers for ${r.days} day(s).`);
    if (failed && r.report_file) bridge?.openData(r.report_file.replace(/[\\/][^\\/]+$/, ""));
  };

  const change = async (changes) => {
    setBusy("settings");
    const r = await bridge?.api("settings", { changes });
    setBusy("");
    if (r?.settings) setS((x) => ({ ...x, settings: r.settings, bytes: r.usage?.bytes || x.bytes }));
    setNote(r?.restart ? "Saved. This one applies the next time Jimmy starts." : "Saved.");
  };
  const clear = async (what) => {
    setBusy(what);
    const r = await bridge?.api("storage_clear", { what });
    setBusy("");
    if (r?.usage) setS((x) => ({ ...x, bytes: r.usage.bytes }));
    setNote(r?.freed !== undefined ? `Freed ${size(r.freed)}.` : "");
  };

  if (!s) return <div className="flex h-full items-center justify-center text-neutral-500"><Loader2 className="animate-spin" size={18} /></div>;
  if (s.error) return <div className="p-8 text-[13px] text-neutral-500">Settings need Jimmy running.</div>;
  const st = s.settings || {};
  const parts = PARTS.filter(([k]) => s.bytes[k] !== undefined && s.bytes[k] > 0);
  const total = parts.reduce((a, [k]) => a + s.bytes[k], 0) || 1;

  const ph = upd?.phase || "idle";
  const pct = Math.round((upd?.progress || 0) * 100);
  const canCheck = !["dev", "off", "downloading", "installing", "checking"].includes(ph);
  const updLabel = {
    idle: "Not checked yet",
    checking: "Checking for updates…",
    uptodate: "Up to date",
    downloading: `Downloading Jimmy ${upd?.latest || ""} · ${pct}%`,
    ready: `Jimmy ${upd?.latest || ""} is ready to install`,
    installing: `Installing Jimmy ${upd?.latest || ""}…`,
    error: upd?.error ? `Couldn't check: ${upd.error}` : "Couldn't check for updates",
    off: "Automatic updates switched off",
    dev: "Development copy",
  }[ph] || ph;

  return (
    <div data-scroll="settings" className="relative h-full min-w-0 flex-1 overflow-y-auto px-6 py-5 [scrollbar-width:thin]">
      <div className="mx-auto grid max-w-[860px] gap-4 pb-10">
        <Section title="Updates" right={<span className="text-[12.5px] tabular-nums text-neutral-400">v{upd?.version || "?"}</span>}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className={`text-[13.5px] font-medium ${ph === "ready" ? "text-sky-200" : ph === "error" ? "text-amber-200" : "text-neutral-100"}`}>
                {updLabel}
              </div>
              {upd?.checked ? (
                <div className="mt-0.5 text-[12px] text-neutral-500">
                  Last checked {ago(upd.checked)}
                </div>
              ) : (
                <div className="mt-0.5 text-[12px] text-neutral-500">
                  Checks GitHub Releases automatically in the background.
                </div>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {ph === "ready" && (
                <button type="button" onClick={() => bridge?.updateNow?.()} className="btn btn-primary px-3.5 py-1.5 text-[12.5px] font-semibold">
                  <Download size={13} /> Update now
                </button>
              )}
              {ph === "checking" || ph === "installing" ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] px-3 py-1.5 text-[12.5px] text-neutral-300">
                  <RefreshCw size={13} className="animate-spin" /> {ph === "installing" ? "Installing…" : "Checking…"}
                </span>
              ) : canCheck ? (
                <button type="button" onClick={() => bridge?.updateCheck?.()} className="btn px-3 py-1.5 text-[12.5px] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.09)]">
                  <RefreshCw size={13} /> {ph === "error" ? "Retry check" : "Check for updates"}
                </button>
              ) : null}
            </div>
          </div>
          {ph === "downloading" && (
            <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
              <div className="h-full origin-left rounded-full bg-sky-400 transition-transform duration-500" style={{ transform: `scaleX(${upd?.progress || 0})` }} />
            </div>
          )}
          <div className="mt-4">
            <Toggle label="Update Jimmy automatically" checked={st.auto_update !== false} onChange={(on) => change({ auto_update: on })} />
          </div>
        </Section>

        <Section title="Storage" right={<span className="text-[13px] text-neutral-300">{size(s.bytes.total)} in all</span>}>
          <div className="flex h-2.5 overflow-hidden rounded-full bg-white/[0.06]">
            {parts.map(([k, , c], i) => (
              <motion.div key={k} className="h-full" style={{ background: c }} initial={{ width: 0 }}
                animate={{ width: `${(100 * s.bytes[k]) / total}%` }} transition={{ delay: i * 0.04 }} />
            ))}
          </div>
          <div className="mt-3 grid grid-cols-4 gap-x-4 gap-y-2">
            {parts.map(([k, label, c]) => (
              <div key={k} className="flex items-center gap-2 text-[12.5px]">
                <span className="size-2 rounded-full" style={{ background: c }} />
                <span className="text-neutral-400">{label}</span><span className="ml-auto tabular-nums text-neutral-200">{size(s.bytes[k])}</span>
              </div>
            ))}
          </div>
          <div className="mt-4 flex items-center gap-2 rounded-xl bg-white/[0.04] px-3.5 py-2.5 text-[12.5px] text-neutral-400">
            <HardDrive size={14} className="text-sky-300" /> <span className="truncate">{s.data_dir}</span>
            {s.encrypted && (
              <span title="The capture database, Jimmy's memory and the screenshots. Another account, or another PC, can't open them."
                className="ml-auto flex shrink-0 items-center gap-1.5 text-emerald-300/90"><Lock size={13} /> Encrypted, only your Windows account opens it</span>
            )}
            <button onClick={() => bridge?.openData(s.data_dir)} className="ml-auto shrink-0 flex items-center gap-1 rounded-md px-2 py-1 text-neutral-300 hover:bg-white/10"><FolderOpen size={13} /> Open</button>
          </div>
        </Section>

        <Section title="Limits">
          <div className="grid grid-cols-2 gap-6">
            <label className="block">
              <div className="flex justify-between text-[13px] text-neutral-300"><span>Keep captures for</span>
                <span className="text-sky-300">{st.retention_days ? `${st.retention_days} days` : "ever"}</span></div>
              <input type="range" min={0} max={5} value={Math.max(0, [7, 14, 30, 90, 365, 0].indexOf(st.retention_days))}
                onChange={(e) => setS((x) => ({ ...x, settings: { ...x.settings, retention_days: [7, 14, 30, 90, 365, 0][+e.target.value] } }))}
                onPointerUp={(e) => change({ retention_days: [7, 14, 30, 90, 365, 0][+e.target.value] })}
                onKeyUp={(e) => { if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) change({ retention_days: [7, 14, 30, 90, 365, 0][+e.target.value] }); }}
                className="mt-3 w-full accent-sky-400" />
            </label>
            <label className="block">
              <div className="flex justify-between text-[13px] text-neutral-300"><span>Never use more than</span>
                <span className="text-sky-300">{st.storage_cap_gb ? `${st.storage_cap_gb} GB` : "no limit"}</span></div>
              <input type="range" min={0} max={200} step={5} value={st.storage_cap_gb || 0}
                onChange={(e) => setS((x) => ({ ...x, settings: { ...x.settings, storage_cap_gb: +e.target.value } }))}
                onPointerUp={(e) => change({ storage_cap_gb: +e.target.value })}
                onKeyUp={(e) => { if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) change({ storage_cap_gb: +e.target.value }); }}
                className="mt-3 w-full accent-sky-400" />
            </label>
          </div>
          <div className="mt-2 text-[12px] text-neutral-500">Applied now. The oldest days go first; today is always kept.</div>
        </Section>

        {/* 1.0.7: the camera, by hand. Both switches apply at once (no restart). */}
        <Section title="Camera" right={<span className={`flex items-center gap-1.5 text-[12.5px] ${st.webcam ? "text-emerald-300" : "text-neutral-500"}`}>
          {st.webcam ? <Camera size={13} /> : <CameraOff size={13} />} {st.webcam ? (st.camera_mode === "always" ? "Always on" : "Only when you're away") : "Off"}</span>}>
          <div className="grid gap-3">
            <Toggle checked={!!st.webcam} onChange={(on) => change({ webcam: on })}
              label="Use the camera" hint="For the privacy curtain: it notices when you leave, or when someone else sits down. Off means nothing watches." />
            <Toggle checked={st.camera_mode !== "always"} disabled={!st.webcam} onChange={(on) => change({ camera_mode: on ? "idle" : "always" })}
              label="Only when I'm away from the keyboard"
              hint="While you type or move the mouse, the camera stays off. After 90 s idle Jimmy looks for a few seconds, then lets go." />
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" onClick={() => { bridge?.api("ask", { q: "remember my face" }); setNote("Started face enrollment on screen."); }}
              className="btn px-3 py-1.5 text-[12.5px]">
              <ScanFace size={13} /> Remember my face
            </button>
            <button type="button" onClick={() => { bridge?.api("ask", { q: "eye calibration" }); setNote("Started eye calibration on screen."); }}
              className="btn px-3 py-1.5 text-[12.5px]">
              <Eye size={13} /> Eye calibration
            </button>
          </div>
        </Section>

        {/* D72: opt-in, off by default; the user can read every file before it goes */}
        <Section title="Help improve Jimmy">
          <Toggle checked={!!st.share_stats} onChange={(on) => change({ share_stats: on })}
            label="Send a daily summary of numbers"
            hint="Once a day: how many requests of each kind, how long they took, which failed or were slow, crashes. Never what you said, what was on screen, window titles or your name. Off means Jimmy never connects for this." />
          <div className="mt-3 text-[12px] text-neutral-500">
            {last.stats_at ? `Last sent ${ago(last.stats_at)} (${last.stats_days} day${last.stats_days === 1 ? "" : "s"})` : "Nothing sent yet"}
            {last.stats_error && last.stats_error_at > (last.stats_at || 0) ? ` \u00b7 last try failed: ${last.stats_error}` : ""}
            {last.report_error && last.report_error_at > (last.report_at || 0) ? ` \u00b7 report failed: ${last.report_error}` : ""}
            {last.report_at ? ` \u00b7 report sent ${ago(last.report_at)}` : ""}
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            {/* the click is the consent: these work with the switch off too */}
            <button type="button" disabled={!!sending} onClick={() => send(false)}
              className="flex items-center gap-1.5 rounded-full bg-white/[0.05] px-3 py-1.5 text-[12.5px] text-neutral-200 hover:bg-white/[0.09] disabled:opacity-50">
              {sending === "stats" ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />} Send now
            </button>
            <button type="button" disabled={!!sending} onClick={() => send(true)}
              title="The report Jimmy makes for problems (this PC, its log, the camera), plus your last 80 requests to Jimmy: what you said to it, what it did and said back. Nothing from your screen or the room."
              className="flex items-center gap-1.5 rounded-full bg-white/[0.05] px-3 py-1.5 text-[12.5px] text-neutral-200 hover:bg-white/[0.09] disabled:opacity-50">
              {sending === "report" ? <Loader2 size={13} className="animate-spin" /> : <FileText size={13} />} Send a diagnostic report
            </button>
            <button type="button" onClick={() => bridge?.openData(`${s.data_dir}\\telemetry`)}
              className="rounded-full px-3 py-1.5 text-[12.5px] text-neutral-400 hover:bg-white/[0.08]">
              See what's sent
            </button>
          </div>
          <div className="mt-2 text-[12px] leading-snug text-neutral-500">
            A diagnostic report adds this PC's details, Jimmy's log and your last 80 requests to Jimmy (what you said to it and what it answered), to help fix what it got wrong. Nothing from your screen or the room.
          </div>
        </Section>

        <Section title="Performance">
          <div className="grid grid-cols-3 gap-3">
            {PROFILES.map(([k, label, Icon, t]) => (
              <button key={k} onClick={() => change({ profile: k, local_ai: k === "full", ...(k === "lite" ? { whisper_model: "small", whisper_device: "cpu", webcam: false } : { whisper_model: "", whisper_device: "" }) })}
                className={`rounded-xl p-3.5 text-left transition-colors duration-150 ${st.profile === k ? "bg-sky-500/[0.14] shadow-[inset_0_0_0_1px_rgba(56,189,248,0.45)]" : "bg-white/[0.04] hover:bg-white/[0.07]"}`}>
                <Icon size={16} className={st.profile === k ? "text-sky-300" : "text-neutral-400"} />
                <div className="mt-2 text-[14px] text-neutral-100">{label}</div>
                <div className="mt-0.5 text-[12px] text-neutral-500">{t}</div>
              </button>
            ))}
          </div>
          <div className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3">
            <Toggle label="Local AI (needs the Full setup's models)" checked={!!st.local_ai} onChange={(on) => change({ local_ai: on })} />
            <Toggle label="Free GPU memory when I'm away" checked={st.gpu_release_away_s > 0}
              onChange={(on) => change({ gpu_release_away_s: on ? 600 : 0 })} />
            {login !== null && (
              <Toggle label={<><Power size={13} className="text-neutral-500" /> Start with Windows</>} checked={!!login}
                onChange={async (on) => setLogin(await bridge?.loginItem(on))} />
            )}
          </div>
        </Section>


        <Section title="Clean up">
          <div className="grid grid-cols-3 gap-3">
            {[["cache", "Downloads cache", "Installers and partial downloads"], ["logs", "Old logs", "Keeps today's log"],
              ["index", "Meaning-search index", "Rebuilt while Jimmy runs"]].map(([k, label, t]) => (
              <button key={k} onClick={() => clear(k)} disabled={!!busy}
                className="flex items-start gap-3 rounded-xl bg-white/[0.04] p-3.5 text-left transition-colors duration-150 hover:bg-white/[0.07] disabled:opacity-50">
                {busy === k ? <Loader2 size={15} className="mt-0.5 animate-spin text-sky-300" /> : <Trash2 size={15} className="mt-0.5 text-neutral-400" />}
                <div><div className="text-[13.5px] text-neutral-100">{label}</div><div className="text-[12px] text-neutral-500">{t}</div></div>
              </button>
            ))}
          </div>
          <div className="mt-3 text-[12px] text-neutral-500">To delete what Jimmy captured in a span, say "Jimmy, forget 1 to 15 September".</div>
        </Section>

        <div className="flex items-center justify-end pb-2">
          {s.installed && (
            <button onClick={() => bridge?.runSetup()} className="flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-[13px] text-neutral-400 hover:bg-white/[0.06] hover:text-neutral-100">
              <RotateCcw size={13} /> Run setup again</button>
          )}
        </div>
      </div>
      {note && (
        <div className={`sticky bottom-4 float-right mr-1 inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12.5px] shadow-lg backdrop-blur-md ${
          note.startsWith("Not sent")
            ? "bg-amber-950/90 text-amber-200 shadow-[inset_0_0_0_1px_rgba(251,191,36,0.3)]"
            : "bg-neutral-900/95 text-emerald-200 shadow-[inset_0_0_0_1px_rgba(52,211,153,0.28)]"
        }`}>
          <Check size={13} /> {note}
        </div>
      )}
    </div>
  );
}
