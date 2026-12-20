import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  Cloud, CloudFog, CloudLightning, CloudMoon, CloudRain, CloudSnow, CloudSun, EyeOff, Loader2, Moon, Music, Sun,
} from "lucide-react";

const GAP = 36;
const SPOTIFY_GREEN = [29, 185, 84];
const JIMMY_SKY = [56, 189, 248];
const JIMMY_VIOLET = [167, 139, 250];
const WEEKDAYS = ["M", "T", "W", "T", "F", "S", "S"];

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

function weatherIconFor(weather) {
  const day = weather?.is_day !== 0;
  switch (weather?.icon) {
    case "clear": return day ? Sun : Moon;
    case "partly": return day ? CloudSun : CloudMoon;
    case "fog": return CloudFog;
    case "rain": return CloudRain;
    case "snow": return CloudSnow;
    case "storm": return CloudLightning;
    default: return Cloud;
  }
}

// Lift dark-but-colored cover art pixels so they remain legible inside dark-mode dots.
function liftRgb(r, g, b) {
  const max = Math.max(r, g, b);
  if (max < 12) return [r + 18, g + 20, b + 24];
  const min = Math.min(r, g, b);
  const sat = max > 0 ? (max - min) / max : 0;
  const targetMin = sat > 0.25 ? 115 : 85;
  if (max < targetMin) {
    const scale = targetMin / max;
    return [
      Math.min(255, Math.round(r * scale)),
      Math.min(255, Math.round(g * scale)),
      Math.min(255, Math.round(b * scale)),
    ];
  }
  return [r, g, b];
}

// Live audio-reactive dot matrix with exact fixed GAP=36 spacing (zero positional shift).
// When Spotify/media provides cover art, the dots themselves light up in the album artwork's colors.
function DotField({ audioRef, accent, playing, artUrl }) {
  const canvasRef = useRef(null);
  const reduced = useReducedMotion();
  const accentRef = useRef(accent);
  const playingRef = useRef(playing);
  const artImgRef = useRef(null);
  const artGridRef = useRef(null); // { cols, rows, rgb: Uint8Array, mask: Float32Array }
  const rebuildRef = useRef(null);
  accentRef.current = accent;
  playingRef.current = playing;

  // Load cover art image whenever media.art changes.
  useEffect(() => {
    if (!artUrl) {
      artImgRef.current = null;
      artGridRef.current = null;
      rebuildRef.current?.();
      return undefined;
    }
    let alive = true;
    const img = new Image();
    img.onload = () => {
      if (!alive) return;
      artImgRef.current = img;
      rebuildRef.current?.();
    };
    img.onerror = () => {
      if (!alive) return;
      artImgRef.current = null;
      artGridRef.current = null;
      rebuildRef.current?.();
    };
    img.src = artUrl;
    return () => { alive = false; };
  }, [artUrl]);

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv || !cv.getContext) return undefined;
    const ctx = cv.getContext("2d");
    const base = document.createElement("canvas");
    const sampler = document.createElement("canvas");
    let W = 0;
    let H = 0;
    let dpr = 1;
    let cols = 0;
    let rows = 0;
    let x0 = 0;
    let rafId = 0;
    let lastBeat = 0;
    let smoothLevel = 0;
    let smoothBass = 0;
    let smoothMid = 0;
    let smoothHigh = 0;
    const waves = [];

    const buildArtGrid = () => {
      const img = artImgRef.current;
      if (!img || cols <= 0 || rows <= 0) {
        artGridRef.current = null;
        return;
      }
      sampler.width = cols;
      sampler.height = rows;
      const sc = sampler.getContext("2d", { willReadFrequently: true });
      sc.clearRect(0, 0, cols, rows);

      // Fit square cover art centered on screen covering ~94% of the smaller axis.
      const sidePx = Math.min(W, H) * 0.94;
      const sideCols = sidePx / GAP;
      const aspect = img.naturalWidth && img.naturalHeight ? img.naturalWidth / img.naturalHeight : 1;
      const drawW = aspect >= 1 ? sideCols * aspect : sideCols;
      const drawH = aspect >= 1 ? sideCols : sideCols / aspect;
      const dx = (cols - drawW) * 0.5;
      const dy = (rows - drawH) * 0.5;
      sc.drawImage(img, dx, dy, drawW, drawH);

      const data = sc.getImageData(0, 0, cols, rows).data;
      const rgb = new Uint8Array(cols * rows * 3);
      const mask = new Float32Array(cols * rows);
      const baseRgb = accentRef.current || SPOTIFY_GREEN;

      const cx = (cols - 1) * 0.5;
      const cy = (rows - 1) * 0.5;
      const halfW = sideCols * 0.52;
      const halfH = sideCols * 0.52;

      for (let ry = 0; ry < rows; ry++) {
        for (let rx = 0; rx < cols; rx++) {
          const i = ry * cols + rx;
          const p = i * 4;
          const alpha = data[p + 3] / 255;
          // Smooth radial/box feather so cover art blends naturally into outer wing dots.
          const nx = Math.abs(rx - cx) / Math.max(1, halfW);
          const ny = Math.abs(ry - cy) / Math.max(1, halfH);
          const edge = Math.max(nx, ny);
          const feather = edge <= 0.78 ? 1 : Math.max(0, 1 - (edge - 0.78) / 0.34);
          const w = alpha * feather;
          mask[i] = w;
          if (w > 0.02) {
            const [lr, lg, lb] = liftRgb(data[p], data[p + 1], data[p + 2]);
            rgb[i * 3] = Math.round(lr * w + baseRgb[0] * (1 - w));
            rgb[i * 3 + 1] = Math.round(lg * w + baseRgb[1] * (1 - w));
            rgb[i * 3 + 2] = Math.round(lb * w + baseRgb[2] * (1 - w));
          } else {
            rgb[i * 3] = baseRgb[0];
            rgb[i * 3 + 1] = baseRgb[1];
            rgb[i * 3 + 2] = baseRgb[2];
          }
        }
      }
      artGridRef.current = { cols, rows, rgb, mask };
    };

    const drawStatic = () => {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, cv.width, cv.height);
      ctx.drawImage(base, 0, 0);
      const ag = artGridRef.current;
      if (reduced && ag && ag.cols === cols && ag.rows === rows) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        for (let ry = 0; ry < rows; ry++) {
          const y = GAP / 2 + ry * GAP;
          for (let rx = 0; rx < cols; rx++) {
            const i = ry * cols + rx;
            const m = ag.mask[i];
            if (m < 0.05) continue;
            const x = x0 + rx * GAP;
            ctx.fillStyle = `rgba(${ag.rgb[i * 3]},${ag.rgb[i * 3 + 1]},${ag.rgb[i * 3 + 2]},${(m * 0.55).toFixed(3)})`;
            ctx.beginPath();
            ctx.arc(x, y, 1.3 + m * 1.9, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
    };

    const size = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      W = window.innerWidth;
      H = window.innerHeight;
      x0 = (W % GAP) / 2;
      cols = Math.max(1, Math.ceil((W - x0) / GAP));
      rows = Math.max(1, Math.ceil((H - GAP / 2) / GAP));
      cv.width = base.width = Math.round(W * dpr);
      cv.height = base.height = Math.round(H * dpr);
      const b = base.getContext("2d");
      b.setTransform(dpr, 0, 0, dpr, 0, 0);
      b.fillStyle = "rgba(255,255,255,0.08)";
      b.beginPath();
      for (let ry = 0; ry < rows; ry++) {
        const y = GAP / 2 + ry * GAP;
        for (let rx = 0; rx < cols; rx++) {
          const x = x0 + rx * GAP;
          b.moveTo(x + 1.15, y);
          b.arc(x, y, 1.15, 0, Math.PI * 2);
        }
      }
      b.fill();
      buildArtGrid();
    };

    rebuildRef.current = () => {
      buildArtGrid();
      if (reduced) drawStatic();
    };

    const spawnWave = (now, k = 0.9, fromCard = false) => {
      if (waves.length >= 4) waves.shift();
      waves.push({
        x: fromCard ? 120 : W * 0.5,
        y: fromCard ? H - 84 : H * 0.5,
        t0: now,
        dur: 1600,
        reach: Math.hypot(W, H) * 0.78,
        band: 105,
        k,
      });
    };

    const frame = (now) => {
      const a = audioRef?.current || {};
      const live = !!a.active;
      const play = playingRef.current;
      const targetLevel = live ? a.level || 0 : play ? 0.24 + 0.08 * Math.sin(now * 0.0026) : 0;
      const targetBass = live ? a.bass || 0 : play ? 0.22 + 0.14 * Math.max(0, Math.sin(now * 0.004)) : 0;
      const targetMid = live ? a.mid || 0 : play ? 0.18 + 0.08 * Math.sin(now * 0.003 + 1.1) : 0;
      const targetHigh = live ? a.high || 0 : play ? 0.14 + 0.06 * Math.sin(now * 0.0052 + 2.2) : 0;

      smoothLevel += (targetLevel - smoothLevel) * 0.18;
      smoothBass += (targetBass - smoothBass) * 0.22;
      smoothMid += (targetMid - smoothMid) * 0.18;
      smoothHigh += (targetHigh - smoothHigh) * 0.16;

      if (a.beat && now - lastBeat > 220) {
        lastBeat = now;
        spawnWave(now, Math.min(1, 0.58 + smoothBass * 0.65), play);
      } else if (!live && play && now - lastBeat > 1750) {
        lastBeat = now;
        spawnWave(now, 0.62, true);
      }

      drawStatic();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const rgbFallback = accentRef.current || JIMMY_SKY;
      const ag = artGridRef.current && artGridRef.current.cols === cols && artGridRef.current.rows === rows
        ? artGridRef.current
        : null;

      // Subtle living corner aura under bottom-left Spotify card.
      if (smoothLevel > 0.02 || play) {
        const g1 = ctx.createRadialGradient(130, H - 90, 12, 130, H - 90, 440);
        g1.addColorStop(0, rgbStr(rgbFallback, 0.11 + smoothBass * 0.14));
        g1.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = g1;
        ctx.fillRect(0, 0, W, H);
      }

      // Advance waves list.
      for (let i = waves.length - 1; i >= 0; i--) {
        if ((now - waves[i].t0) / waves[i].dur >= 1) waves.splice(i, 1);
      }

      const energy = Math.min(1, smoothLevel * 0.95 + smoothMid * 0.55);
      const hasAnyEffect = energy > 0.02 || waves.length > 0 || (ag && play);

      if (hasAnyEffect) {
        const t = now * 0.0021;
        const cx = W * 0.5;
        const cy = H * 0.5;

        // Precompute wave fronts once per frame.
        const activeWaves = waves.map((w) => {
          const p = (now - w.t0) / w.dur;
          return {
            x: w.x,
            y: w.y,
            front: (1 - Math.pow(1 - p, 2.2)) * w.reach,
            invBand: 1 / w.band,
            fade: (1 - p) * w.k,
          };
        });

        for (let ry = 0; ry < rows; ry++) {
          const y = GAP / 2 + ry * GAP;
          const dyc = y - cy;
          for (let rx = 0; rx < cols; rx++) {
            const x = x0 + rx * GAP;
            const idx = ry * cols + rx;
            const dxc = x - cx;
            const dist = Math.hypot(dxc, dyc);

            // Harmonic ambient pulse across the fixed grid.
            const harmonic = Math.sin(dist * 0.015 - t * 2.0 + smoothHigh * 1.8) * 0.5 + 0.5;
            const weave = Math.sin(x * 0.01 + t * 1.3) * Math.cos(y * 0.01 - t * 1.0) * 0.5 + 0.5;
            let e = (harmonic * 0.6 + weave * 0.4) * energy * (ag ? 0.65 : 0.48);

            // Add concentric beat wave intensity (NO x/y displacement — dot distance stays exact!).
            for (let wi = 0; wi < activeWaves.length; wi++) {
              const w = activeWaves[wi];
              const d = Math.hypot(x - w.x, y - w.y);
              const diff = (d - w.front) * w.invBand;
              if (diff > -2 && diff < 2) {
                e += Math.exp(-diff * diff) * w.fade * 0.85;
              }
            }

            // Cover art base visibility inside the dot matrix when music is playing.
            const artMask = ag ? ag.mask[idx] : 0;
            if (ag && play) {
              e = Math.max(e, artMask * (0.28 + smoothBass * 0.34));
            } else if (ag && artMask > 0.05) {
              e = Math.max(e, artMask * 0.16);
            }

            if (e < 0.045) continue;
            const clamped = Math.min(1, e);
            const radius = 1.15 + clamped * (ag && artMask > 0.1 ? 3.55 : 2.85);

            if (ag) {
              const p = idx * 3;
              ctx.fillStyle = `rgba(${ag.rgb[p]},${ag.rgb[p + 1]},${ag.rgb[p + 2]},${Math.min(0.96, clamped).toFixed(3)})`;
            } else {
              const col = harmonic > 0.6 ? rgbFallback : JIMMY_VIOLET;
              ctx.fillStyle = rgbStr(col, Math.min(0.88, clamped));
            }
            ctx.beginPath();
            ctx.arc(x, y, radius, 0, Math.PI * 2);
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
      return () => { window.removeEventListener("resize", onResize); };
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
    return () => { cancelAnimationFrame(rafId); };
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
    return () => { clearInterval(t); };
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
        background: "rgba(13, 13, 16, 0.86)",
        boxShadow: `inset 0 1px 0 ${rgbStr(accent, 0.24)}, inset 0 0 0 1px rgba(255,255,255,0.06), 0 22px 54px -16px rgba(0,0,0,0.85)`,
        backdropFilter: "blur(22px) saturate(1.3)",
      }}
    >
      <div
        aria-hidden
        className="pointer-events-none absolute -left-10 -top-12 size-44 rounded-full opacity-[0.22] blur-2xl"
        style={{ background: accentCss }}
      />

      <div className="relative flex items-center gap-3.5">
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

// Monochrome white bottom-right Clock, Calendar, Location & Weather widget matching "Privacy curtain".
function AmbientCard({ weather }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 15_000);
    return () => { clearInterval(t); };
  }, []);

  const timeStr = now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const dateStr = now.toLocaleDateString([], { weekday: "long", day: "numeric", month: "short" });
  const monthLabel = now.toLocaleDateString([], { month: "long", year: "numeric" });

  const year = now.getFullYear();
  const month = now.getMonth();
  const today = now.getDate();

  const cells = useMemo(() => {
    const first = new Date(year, month, 1);
    const offset = (first.getDay() + 6) % 7; // Monday = 0
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const out = Array(offset).fill(null);
    for (let d = 1; d <= daysInMonth; d++) out.push(d);
    return out;
  }, [year, month]);

  const WIcon = weatherIconFor(weather);

  return (
    <motion.div
      initial={{ opacity: 0, y: 16, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 12, scale: 0.98 }}
      transition={{ duration: 0.28, delay: 0.04, ease: [0.22, 1, 0.36, 1] }}
      className="pointer-events-none absolute bottom-8 right-8 z-10 w-[292px] max-w-[calc(100vw-4rem)] rounded-2xl p-3.5 text-neutral-100"
      style={{
        background: "rgba(13, 13, 16, 0.84)",
        boxShadow: "inset 0 1px 0 rgba(255,255,255,0.09), inset 0 0 0 1px rgba(255,255,255,0.06), 0 22px 54px -16px rgba(0,0,0,0.85)",
        backdropFilter: "blur(22px) saturate(1.1)",
      }}
    >
      {/* Top Row: Live Clock + Weather / Location */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[26px] font-light leading-none tracking-[-0.02em] tabular-nums text-neutral-100">
            {timeStr}
          </div>
          <div className="mt-1.5 text-[11.5px] leading-none text-neutral-400">
            {dateStr}
          </div>
        </div>
        {weather && (
          <div className="flex shrink-0 flex-col items-end text-right">
            <div className="flex items-center gap-1.5">
              <WIcon size={16} strokeWidth={1.7} className="text-neutral-200" />
              <span className="text-[21px] font-light leading-none tabular-nums text-neutral-100">
                {Math.round(weather.temp_c)}°
              </span>
            </div>
            <div className="mt-1.5 max-w-[136px] truncate text-[11px] leading-none text-neutral-400">
              {[weather.label, weather.city].filter(Boolean).join(" · ")}
            </div>
          </div>
        )}
      </div>

      {/* Hairline Divider */}
      <div className="my-2.5 border-t border-white/[0.08]" />

      {/* Compact Mini Calendar */}
      <div className="mb-1.5 text-[11px] font-medium text-neutral-300">
        {monthLabel}
      </div>
      <div className="grid grid-cols-7 gap-y-0.5 text-center">
        {WEEKDAYS.map((w, i) => (
          <span key={i} className="py-0.5 text-[10px] font-medium text-neutral-500">
            {w}
          </span>
        ))}
        {cells.map((d, i) => (
          <span
            key={i}
            className={`mx-auto flex size-[22px] items-center justify-center rounded-full text-[11px] tabular-nums ${
              d === today
                ? "bg-neutral-100 font-semibold text-neutral-950"
                : d ? "text-neutral-400" : ""
            }`}
          >
            {d || ""}
          </span>
        ))}
      </div>
    </motion.div>
  );
}

// D34: the privacy curtain. Opaque, over everything Jimmy can cover (the main
// process grows the window to the whole display while it's down).
export default function Curtain({ why, busy, audioRef, media, weather }) {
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
      <DotField audioRef={audioRef} accent={accent} playing={playing} artUrl={media?.art || null} />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          background: accent
            ? `radial-gradient(ellipse at center, rgba(7,8,11,0.52) 0%, rgba(7,8,11,0.12) 48%, rgba(7,8,11,0.45) 100%)`
            : "radial-gradient(ellipse at center, rgba(56,189,248,0.06), transparent 58%)",
        }}
      />
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.12, duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
        className="relative text-center"
      >
        <EyeOff size={30} className="mx-auto text-neutral-300" />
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

      <AnimatePresence>
        <AmbientCard key="ambient-card" weather={weather} />
      </AnimatePresence>
    </motion.div>
  );
}
