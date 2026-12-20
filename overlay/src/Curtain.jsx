import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { EyeOff, Loader2, Music } from "lucide-react";

const GAP = 36;
const SPOTIFY_GREEN = [29, 185, 84];
const JIMMY_SKY = [56, 189, 248];
const JIMMY_VIOLET = [167, 139, 250];

function rgbStr(rgb, a = 1) {
  return `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a})`;
}

function fmtTime(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, "0")}`;
}

function SpotifyMark({ size = 13 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden className="shrink-0">
      <circle cx="12" cy="12" r="11" fill="#1DB954" />
      <path
        d="M7.2 9.4c3.4-1 7.2-.8 10.2.8M7.9 12.6c2.8-.8 5.9-.6 8.3.7M8.5 15.6c2.2-.6 4.6-.4 6.5.6"
        fill="none"
        stroke="#0a0a0d"
        strokeWidth="1.9"
        strokeLinecap="round"
      />
    </svg>
  );
}

// Live audio-reactive dot field matching Jimmy's website (site/site.js) and film.
function DotField({ audioRef, accent, playing }) {
  const canvasRef = useRef(null);
  const reduced = useReducedMotion();
  const accentRef = useRef(accent);
  const playingRef = useRef(playing);
  accentRef.current = accent;
  playingRef.current = playing;

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv || !cv.getContext) return undefined;
    const ctx = cv.getContext("2d");
    const base = document.createElement("canvas");
    let W = 0;
    let H = 0;
    let dpr = 1;
    let rafId = 0;
    let lastBeat = 0;
    let smoothLevel = 0;
    let smoothBass = 0;
    let smoothMid = 0;
    let smoothHigh = 0;
    const waves = [];

    const size = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      W = window.innerWidth;
      H = window.innerHeight;
      cv.width = base.width = Math.round(W * dpr);
      cv.height = base.height = Math.round(H * dpr);
      const b = base.getContext("2d");
      b.setTransform(dpr, 0, 0, dpr, 0, 0);
      b.fillStyle = "rgba(255,255,255,0.075)";
      b.beginPath();
      const x0 = (W % GAP) / 2;
      for (let y = GAP / 2; y < H; y += GAP) {
        for (let x = x0; x < W; x += GAP) {
          b.moveTo(x + 1.15, y);
          b.arc(x, y, 1.15, 0, Math.PI * 2);
        }
      }
      b.fill();
    };

    const spawnWave = (now, rgb, k = 0.85, fromCard = false) => {
      if (waves.length >= 4) waves.shift();
      const ox = fromCard ? 120 : W * 0.5;
      const oy = fromCard ? H - 84 : H * 0.5;
      waves.push({
        x: ox,
        y: oy,
        rgb,
        t0: now,
        dur: 1550,
        reach: Math.hypot(W, H) * 0.72,
        band: 88,
        k,
      });
    };

    const drawStatic = () => {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, cv.width, cv.height);
      ctx.drawImage(base, 0, 0);
    };

    const frame = (now) => {
      const a = audioRef?.current || {};
      const live = !!a.active;
      const targetLevel = live ? a.level || 0 : playingRef.current ? 0.16 + 0.06 * Math.sin(now * 0.0028) : 0;
      const targetBass = live ? a.bass || 0 : playingRef.current ? 0.14 + 0.08 * Math.max(0, Math.sin(now * 0.0042)) : 0;
      const targetMid = live ? a.mid || 0 : playingRef.current ? 0.12 + 0.05 * Math.sin(now * 0.0031 + 1.2) : 0;
      const targetHigh = live ? a.high || 0 : playingRef.current ? 0.09 + 0.04 * Math.sin(now * 0.0055 + 2.4) : 0;

      smoothLevel += (targetLevel - smoothLevel) * 0.18;
      smoothBass += (targetBass - smoothBass) * 0.22;
      smoothMid += (targetMid - smoothMid) * 0.18;
      smoothHigh += (targetHigh - smoothHigh) * 0.16;

      const rgb = accentRef.current || JIMMY_SKY;
      const altRgb = accentRef.current ? JIMMY_VIOLET : JIMMY_VIOLET;

      if (a.beat && now - lastBeat > 220) {
        lastBeat = now;
        spawnWave(now, rgb, Math.min(1, 0.55 + smoothBass * 0.65), playingRef.current);
      } else if (!live && playingRef.current && now - lastBeat > 1900) {
        lastBeat = now;
        spawnWave(now, rgb, 0.48, true);
      }

      drawStatic();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // Subtle living corner aura under cover art & center badge
      if (smoothLevel > 0.02 || playingRef.current) {
        const g1 = ctx.createRadialGradient(130, H - 90, 10, 130, H - 90, 460);
        g1.addColorStop(0, rgbStr(rgb, 0.1 + smoothBass * 0.14));
        g1.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = g1;
        ctx.fillRect(0, 0, W, H);
      }

      const energy = Math.min(1, smoothLevel * 0.9 + smoothMid * 0.5);
      const x0 = (W % GAP) / 2;

      // Ambient harmonic shimmer reacting continuously to bass / mid / high
      if (energy > 0.025) {
        const t = now * 0.0022;
        const cx = W * 0.5;
        const cy = H * 0.5;
        for (let y = GAP / 2; y < H; y += GAP) {
          for (let x = x0; x < W; x += GAP) {
            const dx = x - cx;
            const dy = y - cy;
            const dist = Math.hypot(dx, dy);
            const harmonic = Math.sin(dist * 0.016 - t * 2.1 + smoothHigh * 2.0) * 0.5 + 0.5;
            const waveX = Math.sin(x * 0.011 + t * 1.4) * Math.cos(y * 0.011 - t * 1.1) * 0.5 + 0.5;
            const e = (harmonic * 0.6 + waveX * 0.4) * energy * 0.52;
            if (e < 0.055) continue;
            const push = e * (4 + smoothBass * 8);
            const inv = dist > 0.001 ? 1 / dist : 0;
            const col = harmonic > 0.62 ? rgb : altRgb;
            ctx.fillStyle = rgbStr(col, Math.min(0.85, e));
            ctx.beginPath();
            ctx.arc(x + dx * inv * push, y + dy * inv * push, 1.2 + e * 2.1, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      // Concentric beat ripples (matching site/site.js Gaussian ring formula)
      for (let i = waves.length - 1; i >= 0; i--) {
        const w = waves[i];
        const t = (now - w.t0) / w.dur;
        if (t >= 1) {
          waves.splice(i, 1);
          continue;
        }
        const front = (1 - Math.pow(1 - t, 2.2)) * w.reach;
        const fade = (1 - t) * w.k;
        const lo = front - w.band * 2;
        const hi = front + w.band * 2;
        for (let y = GAP / 2; y < H; y += GAP) {
          if (Math.abs(y - w.y) > hi) continue;
          for (let x = x0; x < W; x += GAP) {
            const dx = x - w.x;
            const dy = y - w.y;
            const d = Math.hypot(dx, dy);
            if (d < lo || d > hi) continue;
            const e = Math.exp(-Math.pow((d - front) / w.band, 2)) * fade;
            if (e < 0.04) continue;
            const push = (e * 10) / (d || 1);
            ctx.fillStyle = rgbStr(w.rgb, Math.min(1, e));
            ctx.beginPath();
            ctx.arc(x + dx * push, y + dy * push, 1.2 + e * 2.8, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      rafId = requestAnimationFrame(frame);
    };

    size();
    const onResize = () => {
      size();
      if (reduced) drawStatic();
    };
    window.addEventListener("resize", onResize);

    if (reduced) {
      drawStatic();
      return () => window.removeEventListener("resize", onResize);
    }

    rafId = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("resize", onResize);
    };
  }, [audioRef, reduced]);

  return <canvas ref={canvasRef} aria-hidden className="pointer-events-none absolute inset-0 h-full w-full" />;
}

// 4-bar equalizer responding live to Curtain audio bands (no React re-render per frame).
function LiveEq({ audioRef, color, active }) {
  const barsRef = useRef([]);
  const reduced = useReducedMotion();
  useEffect(() => {
    if (!active || reduced) return undefined;
    let rafId = 0;
    const smooth = [0.22, 0.3, 0.25, 0.18];
    const tick = (now) => {
      const a = audioRef?.current || {};
      const live = !!a.active;
      const targets = live
        ? [
            0.2 + (a.bass || 0) * 0.8,
            0.2 + ((a.bass || 0) * 0.4 + (a.mid || 0) * 0.6) * 0.85,
            0.2 + ((a.mid || 0) * 0.7 + (a.high || 0) * 0.3) * 0.85,
            0.18 + (a.high || 0) * 0.82,
          ]
        : [
            0.25 + 0.3 * Math.abs(Math.sin(now * 0.004)),
            0.35 + 0.45 * Math.abs(Math.sin(now * 0.0052 + 1.1)),
            0.3 + 0.4 * Math.abs(Math.sin(now * 0.0046 + 2.1)),
            0.2 + 0.3 * Math.abs(Math.sin(now * 0.006 + 3.0)),
          ];
      for (let i = 0; i < 4; i++) {
        smooth[i] += (Math.min(1, targets[i]) - smooth[i]) * 0.25;
        const el = barsRef.current[i];
        if (el) el.style.transform = `scaleY(${smooth[i].toFixed(3)})`;
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [audioRef, active, reduced]);

  return (
    <span className="flex h-3.5 items-end gap-[2.5px]" aria-hidden>
      {[0, 1, 2, 3].map((i) => (
        <span
          key={i}
          ref={(el) => { barsRef.current[i] = el; }}
          className="block h-full w-[2.5px] origin-bottom rounded-full"
          style={{ background: color, transform: active ? "scaleY(0.35)" : "scaleY(0.22)" }}
        />
      ))}
    </span>
  );
}

// Premium bottom-left cover art status card shown while Spotify / media is active under the curtain.
function MediaCard({ media, audioRef }) {
  const accent = media.accent || (media.is_spotify ? SPOTIFY_GREEN : JIMMY_SKY);
  const accentCss = rgbStr(accent, 1);
  const playing = media.status === "playing";
  const hasDur = Number(media.duration_s) > 0;
  const [pos, setPos] = useState(Number(media.position_s) || 0);

  useEffect(() => {
    setPos(Number(media.position_s) || 0);
  }, [media.position_s, media.title, media.artist]);

  useEffect(() => {
    if (!playing || !hasDur) return undefined;
    const t = setInterval(() => {
      setPos((p) => Math.min(Number(media.duration_s), p + 1));
    }, 1000);
    return () => clearInterval(t);
  }, [playing, hasDur, media.duration_s]);

  const pct = hasDur ? Math.max(0, Math.min(1, pos / Number(media.duration_s))) : 0;
  const subtitle = [media.artist, media.album].filter(Boolean).join(" · ");

  return (
    <motion.div
      initial={{ opacity: 0, y: 16, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 12, scale: 0.98 }}
      transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
      className="pointer-events-none absolute bottom-8 left-8 z-10 w-[348px] max-w-[calc(100vw-4rem)] overflow-hidden rounded-2xl p-3"
      style={{
        background: "rgba(13, 13, 16, 0.88)",
        boxShadow: `inset 0 1px 0 ${rgbStr(accent, 0.24)}, inset 0 0 0 1px rgba(255,255,255,0.06), 0 22px 54px -16px rgba(0,0,0,0.85)`,
        backdropFilter: "blur(22px) saturate(1.3)",
      }}
    >
      {/* Subtle album-art color wash */}
      <div
        aria-hidden
        className="pointer-events-none absolute -left-10 -top-12 size-44 rounded-full opacity-[0.22] blur-2xl"
        style={{ background: accentCss }}
      />

      <div className="relative flex items-center gap-3.5">
        {/* Album Art / Bespoke Fallback */}
        <div
          className="relative size-[68px] shrink-0 overflow-hidden rounded-xl"
          style={{ boxShadow: `0 8px 24px -8px ${rgbStr(accent, 0.55)}, inset 0 0 0 1px rgba(255,255,255,0.08)` }}
        >
          {media.art ? (
            <img
              src={media.art}
              alt=""
              draggable={false}
              className="h-full w-full object-cover"
            />
          ) : (
            <div
              className="flex h-full w-full items-center justify-center"
              style={{
                background: `radial-gradient(circle at 30% 25%, ${rgbStr(accent, 0.45)}, rgba(16,18,24,0.96) 72%)`,
              }}
            >
              {media.is_spotify ? <SpotifyMark size={28} /> : <Music size={24} className="text-neutral-200" />}
            </div>
          )}
        </div>

        {/* Meta + Live Equalizer + Progress */}
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex min-w-0 items-center gap-1.5 text-[11px] font-medium text-neutral-300">
              {media.is_spotify ? <SpotifyMark size={13} /> : <Music size={12} style={{ color: accentCss }} />}
              <span className="truncate">{media.app || (media.is_spotify ? "Spotify" : "Now playing")}</span>
            </span>
            {playing ? (
              <LiveEq audioRef={audioRef} color={accentCss} active={playing} />
            ) : (
              <span className="rounded-full bg-white/[0.08] px-2 py-[1px] text-[10.5px] text-neutral-400">Paused</span>
            )}
          </div>

          <div className="mt-1 truncate text-[14.5px] font-semibold leading-tight tracking-[-0.01em] text-neutral-50">
            {media.title}
          </div>
          {subtitle && (
            <div className="mt-0.5 truncate text-[12.5px] leading-snug text-neutral-400">
              {subtitle}
            </div>
          )}

          {hasDur && (
            <div className="mt-2 flex items-center gap-2">
              <div className="h-[3px] flex-1 overflow-hidden rounded-full bg-white/[0.1]">
                <div
                  className="h-full origin-left rounded-full transition-transform duration-700 ease-linear"
                  style={{ background: accentCss, transform: `scaleX(${pct})` }}
                />
              </div>
              <span className="shrink-0 text-[10.5px] tabular-nums text-neutral-400">
                {fmtTime(pos)} / {fmtTime(media.duration_s)}
              </span>
            </div>
          )}
        </div>
      </div>
    </motion.div>
  );
}

// D34: the privacy curtain. Opaque, over everything Jimmy can cover (the main
// process grows the window to the whole display while it's down).
export default function Curtain({ why, busy, audioRef, media }) {
  const accent = media?.accent || (media?.is_spotify ? SPOTIFY_GREEN : null);
  const playing = media?.status === "playing";
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: 0.35 } }}
      transition={{ duration: 0.14 }}
      className="pointer-events-none absolute inset-0 z-[100] flex items-center justify-center bg-[#07080b]"
    >
      <DotField audioRef={audioRef} accent={accent} playing={playing} />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          background: accent
            ? `radial-gradient(ellipse at center, ${rgbStr(accent, 0.08)}, transparent 58%)`
            : "radial-gradient(ellipse at center, rgba(56,189,248,0.07), transparent 58%)",
        }}
      />
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.12, duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
        className="relative text-center"
      >
        <EyeOff size={30} className="mx-auto text-neutral-400" />
        <div className="mt-3 text-[16px] font-medium text-neutral-100">Privacy curtain</div>
        <div className="mt-1 flex items-center justify-center gap-1.5 text-[13px] text-neutral-400">
          {busy && <Loader2 size={13} className="animate-spin text-sky-300" />}
          {why}
        </div>
      </motion.div>

      <AnimatePresence>
        {media && media.title && (
          <MediaCard key={`${media.app}-${media.title}-${media.artist}`} media={media} audioRef={audioRef} />
        )}
      </AnimatePresence>
    </motion.div>
  );
}
