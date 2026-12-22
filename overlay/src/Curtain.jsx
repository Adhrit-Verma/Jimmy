import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  Cloud, CloudFog, CloudLightning, CloudMoon, CloudRain, CloudSnow, CloudSun, EyeOff, Loader2, Moon, Music, Sun,
} from "lucide-react";

// 2x density on each axis (+1 intermediate dot between every 36 px pair along X and Y).
const GAP = 18;
const SPOTIFY_GREEN = [29, 185, 84];
const JIMMY_SKY = [56, 189, 248];
const JIMMY_VIOLET = [167, 139, 250];
const WEEKDAYS3 = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"];

function rgbStr(rgb, a = 1) {
  return `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a})`;
}

function fmtTime(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, "0")}`;
}

function SpotifyMark({ size = 12 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden className="shrink-0">
      <circle cx="12" cy="12" r="11" fill="#1DB954" />
      <path
        d="M7.2 9.4c3.4-1 7.2-.8 10.2.8M7.9 12.6c2.8-.8 5.9-.6 8.3.7M8.5 15.6c2.2-.6 4.6-.4 6.5.6"
        fill="none"
        stroke="#07080b"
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

// Enhance vibrancy & perceptual gamma for LED dot pixels while preserving true dark-shadow contrast
// (near-black pixels stay dark so silhouettes, faces, and high-contrast covers read crisply).
function tunePixelRgb(r, g, b) {
  const luma = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  if (luma < 0.025) return [r, g, b, 0];
  // Mild saturation boost around perceptual luma + gentle 0.84 display gamma.
  const gray = luma * 255;
  const sat = 1.22;
  const boost = (c) => {
    const v = Math.max(0, Math.min(255, gray + (c - gray) * sat));
    return Math.min(255, Math.round(Math.pow(v / 255, 0.84) * 255));
  };
  const nr = boost(r);
  const ng = boost(g);
  const nb = boost(b);
  const nluma = Math.min(1, (0.2126 * nr + 0.7152 * ng + 0.0722 * nb) / 255);
  return [nr, ng, nb, nluma];
}

// Pure dot-matrix audio visualizer (no background image layer):
// Combines the original Jimmy harmonic shimmer & concentric beat ripples across the whole curtain
// with a high-density GAP=18 LED pixel matrix that renders cover art purely through lit dots.
function DotField({ audioRef, accent, playing, artUrl }) {
  const canvasRef = useRef(null);
  const reduced = useReducedMotion();
  const accentRef = useRef(accent);
  const playingRef = useRef(playing);
  const artImgRef = useRef(null);
  const artGridRef = useRef(null); // { cols, rows, rgb: Uint8Array, luma: Float32Array, mask: Float32Array }
  const rebuildRef = useRef(null);
  accentRef.current = accent;
  playingRef.current = playing;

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
    let visPresence = 0;
    const waves = [];
    // A song change: the dots of the last cover melt into the next one, and the colour follows.
    const FADE_MS = 900;
    let fromGrid = null;
    let fadeAt = 0;
    let shown = null;              // what's on screen now (a mix while fading)
    let mix = null;
    let tint = null;
    const blend = (a, b, k) => {
      if (!mix || mix.cols !== b.cols || mix.rows !== b.rows) {
        mix = { cols: b.cols, rows: b.rows, rgb: new Uint8Array(b.rgb.length),
                luma: new Float32Array(b.luma.length), mask: new Float32Array(b.mask.length) };
      }
      for (let i = 0; i < b.mask.length; i++) {
        mix.mask[i] = a.mask[i] + (b.mask[i] - a.mask[i]) * k;
        mix.luma[i] = a.luma[i] + (b.luma[i] - a.luma[i]) * k;
      }
      for (let i = 0; i < b.rgb.length; i++) mix.rgb[i] = a.rgb[i] + (b.rgb[i] - a.rgb[i]) * k;
      return mix;
    };
    const blank = (g) => ({ cols: g.cols, rows: g.rows, rgb: g.rgb,
                            luma: new Float32Array(g.luma.length), mask: new Float32Array(g.mask.length) });

    const buildArtGrid = () => {
      const img = artImgRef.current;
      if (!img || cols <= 0 || rows <= 0 || W <= 0 || H <= 0) {
        artGridRef.current = null;
        return;
      }

      // 2x supersampled grid (2x2 sub-samples per dot) preserves fine lines, claws, eyes, and lettering.
      const SS = 2;
      const sCols = cols * SS;
      const sRows = rows * SS;
      sampler.width = sCols;
      sampler.height = sRows;
      const sc = sampler.getContext("2d", { willReadFrequently: true });
      sc.clearRect(0, 0, sCols, sRows);

      // Fit cover art end-to-end across the full screen width without stretching;
      // align to the top so top and middle stay visible while any bottom overflow crops naturally.
      const aspect = img.naturalWidth && img.naturalHeight ? img.naturalWidth / img.naturalHeight : 1;
      const artW = W;
      const artH = W / aspect;
      const artX = 0;
      const artY = artH < H ? (H - artH) * 0.5 : 0;

      const sDrawX = ((artX - x0) / GAP + 0.5) * SS;
      const sDrawY = ((artY - GAP * 0.5) / GAP + 0.5) * SS;
      const sDrawW = (artW / GAP) * SS;
      const sDrawH = (artH / GAP) * SS;
      sc.drawImage(img, sDrawX, sDrawY, sDrawW, sDrawH);

      const data = sc.getImageData(0, 0, sCols, sRows).data;
      const rgb = new Uint8Array(cols * rows * 3);
      const luma = new Float32Array(cols * rows);
      const mask = new Float32Array(cols * rows);

      for (let ry = 0; ry < rows; ry++) {
        const dotY = GAP * 0.5 + ry * GAP;
        if (dotY < artY - GAP || dotY > artY + artH + GAP) continue;
        for (let rx = 0; rx < cols; rx++) {
          const idx = ry * cols + rx;

          // Pool 2x2 subpixels: blend peak-luminance detail (62%) with mean (38%) so thin details stay crisp.
          let sumR = 0, sumG = 0, sumB = 0, sumA = 0;
          let peakL = -1, peakR = 0, peakG = 0, peakB = 0;
          for (let sy = 0; sy < SS; sy++) {
            const py = ry * SS + sy;
            for (let sx = 0; sx < SS; sx++) {
              const px = rx * SS + sx;
              const p = (py * sCols + px) * 4;
              const r = data[p], g = data[p + 1], b = data[p + 2], a = data[p + 3];
              sumR += r; sumG += g; sumB += b; sumA += a;
              const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
              if (l > peakL) {
                peakL = l; peakR = r; peakG = g; peakB = b;
              }
            }
          }
          const invN = 1 / (SS * SS);
          const alpha = (sumA * invN) / 255;
          if (alpha <= 0.02) continue;

          const mr = sumR * invN, mg = sumG * invN, mb = sumB * invN;
          const br = Math.round(peakR * 0.62 + mr * 0.38);
          const bg = Math.round(peakG * 0.62 + mg * 0.38);
          const bb = Math.round(peakB * 0.62 + mb * 0.38);
          const [tr, tg, tb, tl] = tunePixelRgb(br, bg, bb);

          rgb[idx * 3] = tr;
          rgb[idx * 3 + 1] = tg;
          rgb[idx * 3 + 2] = tb;
          luma[idx] = tl;
          mask[idx] = alpha;
        }
      }
      artGridRef.current = { cols, rows, rgb, luma, mask };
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
            const l = ag.luma[i];
            if (m < 0.05 || l < 0.03) continue;
            const x = x0 + rx * GAP;
            const v = m * (0.25 + 0.75 * l);
            ctx.fillStyle = `rgba(${ag.rgb[i * 3]},${ag.rgb[i * 3 + 1]},${ag.rgb[i * 3 + 2]},${Math.min(0.85, v).toFixed(3)})`;
            ctx.beginPath();
            ctx.arc(x, y, 0.9 + v * 2.4, 0, Math.PI * 2);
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
      b.fillStyle = "rgba(255,255,255,0.068)";
      b.beginPath();
      for (let ry = 0; ry < rows; ry++) {
        const y = GAP / 2 + ry * GAP;
        for (let rx = 0; rx < cols; rx++) {
          const x = x0 + rx * GAP;
          b.moveTo(x + 0.85, y);
          b.arc(x, y, 0.85, 0, Math.PI * 2);
        }
      }
      b.fill();
      buildArtGrid();
    };

    rebuildRef.current = () => {
      const before = shown;
      buildArtGrid();
      const next = artGridRef.current;
      // copy: `shown` may be the mix buffer the next frame writes into
      fromGrid = before && (!next || (before.cols === next.cols && before.rows === next.rows))
        ? { cols: before.cols, rows: before.rows, rgb: before.rgb.slice(), luma: before.luma.slice(), mask: before.mask.slice() }
        : null;
      fadeAt = performance.now();
      if (reduced) drawStatic();
    };

    const spawnWave = (now, rgb, k = 0.88, fromWidget = true) => {
      if (waves.length >= 4) waves.shift();
      // Emit sound ripples from the bottom-left Spotify widget (album sleeve center) across the full diagonal.
      waves.push({
        x: fromWidget ? 70 : W * 0.5,
        y: fromWidget ? H - 66 : H * 0.5,
        rgb,
        t0: now,
        dur: fromWidget ? 2100 : 1600,
        reach: Math.hypot(W, H) * (fromWidget ? 1.06 : 0.74),
        band: 96,
        k,
      });
    };

    const frame = (now) => {
      const a = audioRef?.current || {};
      // The meter's frames come every 40 ms while there's sound: an old one is silence, not a
      // level frozen at its last value. No word from it at all while music plays: move anyway.
      const age = a.at ? now - a.at : Infinity;
      const live = !!a.active && age < 400;
      const play = playingRef.current;
      const fallback = play && age > 1500;
      const targetLevel = live ? a.level || 0 : fallback ? 0.28 + 0.1 * Math.sin(now * 0.0028) : 0;
      const targetBass = live ? a.bass || 0 : fallback ? 0.24 + 0.14 * Math.max(0, Math.sin(now * 0.0042)) : 0;
      const targetMid = live ? a.mid || 0 : fallback ? 0.2 + 0.08 * Math.sin(now * 0.0031 + 1.2) : 0;
      const targetHigh = live ? a.high || 0 : fallback ? 0.14 + 0.06 * Math.sin(now * 0.0055 + 2.4) : 0;

      // Asymmetric audio attack/release: crisp rise when sound enters, graceful decay when sound stops.
      smoothLevel += (targetLevel - smoothLevel) * (targetLevel > smoothLevel ? 0.2 : 0.085);
      smoothBass += (targetBass - smoothBass) * (targetBass > smoothBass ? 0.24 : 0.095);
      smoothMid += (targetMid - smoothMid) * (targetMid > smoothMid ? 0.2 : 0.085);
      smoothHigh += (targetHigh - smoothHigh) * (targetHigh > smoothHigh ? 0.18 : 0.085);

      const soundOn = live || fallback;
      const targetVis = soundOn ? 1 : 0;
      visPresence += (targetVis - visPresence) * (soundOn ? 0.075 : 0.042);
      if (visPresence < 0.002 && !soundOn) visPresence = 0;

      const want = accentRef.current || JIMMY_SKY;
      tint = tint ? tint.map((v, i) => v + (want[i] - v) * 0.05) : [...want];
      const rgb = tint.map(Math.round);
      const fits = (g) => g && g.cols === cols && g.rows === rows;
      let ag = fits(artGridRef.current) ? artGridRef.current : null;
      const k = fadeAt ? Math.min(1, (now - fadeAt) / FADE_MS) : 1;
      if (k < 1) {
        const from = fits(fromGrid) ? fromGrid : null;
        const eased = k * k * (3 - 2 * k);
        if (ag) ag = blend(from || blank(ag), ag, eased);
        else if (from) ag = blend(from, blank(from), eased);
      }
      shown = ag;

      if (a.beat && now - lastBeat > 220) {
        lastBeat = now;
        spawnWave(now, rgb, Math.min(1, 0.58 + smoothBass * 0.65), true);
      } else if (fallback && now - lastBeat > 1750) {
        lastBeat = now;
        spawnWave(now, rgb, 0.66, true);
      }

      // Start from clean resting dot grid on pure #07080b black (zero background image layer).
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, cv.width, cv.height);
      ctx.drawImage(base, 0, 0);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      for (let i = waves.length - 1; i >= 0; i--) {
        if ((now - waves[i].t0) / waves[i].dur >= 1) waves.splice(i, 1);
      }

      const energy = Math.min(1, smoothLevel * 0.92 + smoothMid * 0.52);
      const hasAnyEffect = visPresence > 0.004 && (energy > 0.004 || waves.length > 0);

      if (hasAnyEffect) {
        const t = now * 0.0022;
        const cx = W * 0.5;
        const cy = H * 0.5;
        const ox = 70;
        const oy = H - 66;

        const activeWaves = waves.map((w) => {
          const p = (now - w.t0) / w.dur;
          const front = (1 - Math.pow(1 - p, 2.2)) * w.reach;
          return {
            x: w.x,
            y: w.y,
            rgb: w.rgb,
            front,
            lo: front - w.band * 2,
            hi: front + w.band * 2,
            invBand: 1 / w.band,
            fade: (1 - p) * w.k,
          };
        });

        for (let ry = 0; ry < rows; ry++) {
          const y = GAP / 2 + ry * GAP;
          const dy = y - cy;
          const dyo = y - oy;
          for (let rx = 0; rx < cols; rx++) {
            const x = x0 + rx * GAP;
            const idx = ry * cols + rx;
            const dx = x - cx;
            const dist = Math.hypot(x - ox, dyo);

            // First-version ambient harmonic audio shimmer + concentric Gaussian beat ripples.
            const harmonic = Math.sin(dist * 0.016 - t * 2.1 + smoothHigh * 2.0) * 0.5 + 0.5;
            const waveX = Math.sin(x * 0.011 + t * 1.4) * Math.cos(y * 0.011 - t * 1.1) * 0.5 + 0.5;
            const shimmer = (harmonic * 0.6 + waveX * 0.4) * energy;

            let ripple = 0;
            let pushX = 0;
            let pushY = 0;
            for (let wi = 0; wi < activeWaves.length; wi++) {
              const w = activeWaves[wi];
              const wx = x - w.x;
              const wy = y - w.y;
              if (Math.abs(wy) > w.hi || Math.abs(wx) > w.hi) continue;
              const d = Math.hypot(wx, wy);
              if (d < w.lo || d > w.hi) continue;
              const diff = (d - w.front) * w.invBand;
              const rw = Math.exp(-diff * diff) * w.fade;
              ripple += rw;
              if (d > 1) {
                const p = (rw * 3.2) / d;
                pushX += wx * p;
                pushY += wy * p;
              }
            }

            // Softly calm dot intensity directly underneath the 3 frameless text lockups so typography stays razor-legible.
            const cNorm = Math.hypot(dx / 170, (dy - 4) / 56);
            const centerClear = cNorm >= 1 ? 1 : 0.22 + 0.78 * (cNorm * cNorm);
            const blNorm = Math.hypot(Math.max(0, x - 40) / 365, Math.max(0, H - 36 - y) / 115);
            const blClear = x < 410 && y > H - 155 && blNorm < 1 ? 0.08 + 0.92 * (blNorm * blNorm) : 1;
            const brNorm = Math.hypot(Math.max(0, W - 40 - x) / 475, Math.max(0, H - 36 - y) / 160);
            const brClear = x > W - 520 && y > H - 200 && brNorm < 1 ? 0.06 + 0.94 * (brNorm * brNorm) : 1;
            const uiClear = Math.min(centerClear, blClear, brClear);

            const artMask = ag ? ag.mask[idx] : 0;
            const artLuma = ag ? ag.luma[idx] : 0;

            // First-version outer audio shimmer + concentric beat wave energy & color.
            const wingE = Math.min(1, shimmer * 0.44 + ripple * 0.88);
            const wingCol = ripple > shimmer * 0.55 || harmonic > 0.62 ? rgb : JIMMY_VIOLET;

            if (ag && artMask > 0.01) {
              // Cover-art dots only light up in color when audio waves (shimmer / beat ripples) hit them.
              const lumaCurve = Math.pow(artLuma, 0.7);
              const waveHit = shimmer * 0.95 + ripple * 1.15;
              const artE = artLuma > 0.03
                ? Math.min(1, waveHit * (0.32 + 0.9 * lumaCurve))
                : wingE * 0.22;

              const e = (artE * artMask + wingE * (1 - artMask)) * uiClear * visPresence;
              if (e < 0.008) continue;

              const p = idx * 3;
              const surge = ripple > 0.12 ? Math.min(38, Math.round(ripple * 28 * visPresence)) : 0;
              const ar = artLuma > 0.03 ? Math.min(255, ag.rgb[p] + surge) : wingCol[0];
              const agc = artLuma > 0.03 ? Math.min(255, ag.rgb[p + 1] + surge) : wingCol[1];
              const ab = artLuma > 0.03 ? Math.min(255, ag.rgb[p + 2] + surge) : wingCol[2];

              const colMix = artLuma > 0.03 ? artMask : artMask * 0.35;
              const r = Math.round(ar * colMix + wingCol[0] * (1 - colMix));
              const g = Math.round(agc * colMix + wingCol[1] * (1 - colMix));
              const b = Math.round(ab * colMix + wingCol[2] * (1 - colMix));

              const artRad = 0.85 + e * (1.35 + 2.2 * lumaCurve);
              const wingRad = 0.85 + e * 2.05;
              const radius = artRad * artMask + wingRad * (1 - artMask);
              // Smooth zero-cliff alpha ramp so dots fade all the way to 0 without popping.
              const smoothAlpha = Math.min(0.97, Math.pow(e, 0.82) * 0.98);
              const kPush = (1 - artMask * 0.55) * visPresence;

              ctx.fillStyle = `rgba(${r},${g},${b},${smoothAlpha.toFixed(3)})`;
              ctx.beginPath();
              ctx.arc(x + pushX * kPush, y + pushY * kPush, radius, 0, Math.PI * 2);
              ctx.fill();
            } else {
              const e = wingE * uiClear * visPresence;
              if (e < 0.008) continue;
              const smoothAlpha = Math.min(0.86, Math.pow(e, 0.85) * 0.92);
              ctx.fillStyle = rgbStr(wingCol, smoothAlpha);
              ctx.beginPath();
              ctx.arc(x + pushX * visPresence, y + pushY * visPresence, 0.85 + e * 2.05, 0, Math.PI * 2);
              ctx.fill();
            }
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
      const live = !!a.active && now - a.at < 400;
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
    <span className="flex h-3 items-end gap-[2px]" aria-hidden>
      {[0, 1, 2, 3].map((i) => (
        <span
          key={i}
          ref={(el) => { barsRef.current[i] = el; }}
          className="block h-full w-[2px] origin-bottom rounded-full"
          style={{ background: color, transform: active ? "scaleY(0.35)" : "scaleY(0.22)" }}
        />
      ))}
    </span>
  );
}

// Frameless bottom-left Now Playing lockup designed directly onto the curtain (no card container).
const swap = {
  initial: { opacity: 0, y: 6 }, animate: { opacity: 1, y: 0 }, exit: { opacity: 0, y: -6 },
  transition: { duration: 0.32, ease: [0.22, 1, 0.36, 1] },
};

function MediaCard({ media, audioRef }) {
  const accent = media.accent || (media.is_spotify ? SPOTIFY_GREEN : JIMMY_SKY);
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
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 8 }}
      transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
      className="pointer-events-none absolute bottom-9 left-10 z-10 max-w-[calc(50vw-3.5rem)]"
    >
      <div
        aria-hidden
        className="pointer-events-none absolute -bottom-9 -left-10 -z-10 h-[230px] w-[500px]"
        style={{
          background: "radial-gradient(ellipse at 0% 100%, rgba(7,8,11,0.97) 0%, rgba(7,8,11,0.82) 42%, rgba(7,8,11,0) 78%)",
        }}
      />

      <div className="flex items-center gap-4">
        <div
          className="relative size-[60px] shrink-0 overflow-hidden rounded-[10px]"
          style={{
            boxShadow: "0 12px 28px -8px rgba(0,0,0,0.85), 0 0 0 1px rgba(255,255,255,0.12)",
          }}
        >
          <AnimatePresence initial={false}>
          {media.art ? (
            <motion.img
              key={media.art}
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.5 }}
              src={media.art}
              alt=""
              draggable={false}
              className="absolute inset-0 h-full w-full object-cover"
            />
          ) : (
            <motion.div
              key="none"
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.5 }}
              className="absolute inset-0 flex items-center justify-center"
              style={{
                background: `radial-gradient(circle at 30% 25%, ${rgbStr(accent, 0.38)}, rgba(14,15,20,0.96) 74%)`,
              }}
            >
              {media.is_spotify ? <SpotifyMark size={24} /> : <Music size={22} className="text-neutral-200" />}
            </motion.div>
          )}
          </AnimatePresence>
        </div>

        <div className="min-w-0">
          <div className="flex items-center gap-2 text-[11px] font-medium tracking-[0.01em] text-neutral-400">
            {media.is_spotify ? <SpotifyMark size={12} /> : <Music size={11.5} className="text-neutral-300" />}
            <span className="truncate">{media.app || (media.is_spotify ? "Spotify" : "Now playing")}</span>
            <span className="text-neutral-600">·</span>
            {playing ? (
              <LiveEq audioRef={audioRef} color="rgba(245,245,245,0.88)" active={playing} />
            ) : (
              <span className="text-neutral-500">Paused</span>
            )}
          </div>

          <div className="relative w-[280px]">
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.div key={`${media.title}-${media.artist}`} {...swap}>
                <div className="mt-1 truncate text-[15.5px] font-medium leading-tight tracking-[-0.015em] text-neutral-100">
                  {media.title}
                </div>
                {subtitle && (
                  <div className="mt-0.5 truncate text-[12.5px] leading-snug text-neutral-400">{subtitle}</div>
                )}
              </motion.div>
            </AnimatePresence>
          </div>

          {hasDur && (
            <div className="mt-2.5 flex items-center gap-2.5">
              <div className="h-[1.5px] w-[168px] overflow-hidden rounded-full bg-white/[0.15]">
                <div
                  className="h-full origin-left rounded-full bg-neutral-100/90 transition-transform duration-700 ease-linear"
                  style={{ transform: `scaleX(${pct})` }}
                />
              </div>
              <span className="shrink-0 text-[10.5px] tabular-nums text-neutral-500">
                {fmtTime(pos)} / {fmtTime(media.duration_s)}
              </span>
            </div>
          )}
        </div>
      </div>
    </motion.div>
  );
}

// Frameless monochrome white bottom-right Horizon Ribbon: Clock, Weather/Location & 7-day Week Strip.
function AmbientCard({ weather }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 15_000);
    return () => { clearInterval(t); };
  }, []);

  const timeStr = now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const monthShort = now.toLocaleDateString([], { month: "short" }).toUpperCase();

  const year = now.getFullYear();
  const month = now.getMonth();
  const today = now.getDate();

  const { weekDays, monthPct } = useMemo(() => {
    const dow = (now.getDay() + 6) % 7; // Monday = 0
    const monday = new Date(year, month, today - dow);
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const list = Array.from({ length: 7 }, (_, i) => {
      const d = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i);
      return {
        num: d.getDate(),
        label: WEEKDAYS3[i],
        isToday: d.getFullYear() === year && d.getMonth() === month && d.getDate() === today,
        isOtherMonth: d.getMonth() !== month,
        isWeekend: i >= 5,
      };
    });
    return { weekDays: list, monthPct: Math.max(0.03, Math.min(1, today / daysInMonth)) };
  }, [year, month, today]);

  const WIcon = weatherIconFor(weather);

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 8 }}
      transition={{ duration: 0.28, delay: 0.04, ease: [0.22, 1, 0.36, 1] }}
      className="pointer-events-none absolute bottom-9 right-10 z-10 w-[448px] max-w-[calc(52vw-3rem)] text-white"
    >
      {/* Seamless low-profile dark corner cushion (no edges, no card) */}
      <div
        aria-hidden
        className="pointer-events-none absolute -bottom-9 -right-10 -z-10 h-[230px] w-[580px]"
        style={{
          background: "radial-gradient(ellipse at 100% 100%, rgba(7,8,11,0.97) 0%, rgba(7,8,11,0.84) 48%, rgba(7,8,11,0) 78%)",
        }}
      />

      {/* Upper Tier: Live Clock / Weather & Location */}
      <div className="flex items-baseline justify-end gap-4 drop-shadow-[0_2px_12px_rgba(0,0,0,0.85)]">
        <span className="whitespace-nowrap text-[38px] font-extralight leading-none tracking-[-0.03em] tabular-nums text-white">
          {timeStr}
        </span>
        {weather && (
          <>
            <span className="text-[22px] font-extralight leading-none text-white/25" aria-hidden>/</span>
            <div className="flex min-w-0 items-baseline gap-2">
              <WIcon size={17} strokeWidth={1.7} className="shrink-0 self-center text-neutral-100" />
              <span className="whitespace-nowrap text-[24px] font-light leading-none tabular-nums text-white">
                {Math.round(weather.temp_c)}°
              </span>
              <span className="truncate text-[12.5px] leading-snug text-neutral-300/85">
                {[weather.label, weather.city].filter(Boolean).join(" · ")}
              </span>
            </div>
          </>
        )}
      </div>

      {/* Lower Tier: Month Anchor + 7-Day Horizontal Week Strip */}
      <div className="mt-3.5 flex items-center justify-between gap-3.5 border-t border-white/[0.14] pt-3">
        <div className="shrink-0 text-left">
          <div className="font-mono text-[12px] font-semibold leading-tight tracking-[0.1em] text-white">
            {monthShort}
          </div>
          <div className="mt-0.5 font-mono text-[11px] leading-tight tabular-nums text-neutral-400">
            {year}
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {weekDays.map((d) => (
            <div
              key={`${d.label}-${d.num}`}
              className={`flex w-[44px] flex-col items-center gap-1 rounded-[10px] py-1.5 text-center ${
                d.isToday
                  ? "bg-white text-[#07080b] shadow-[0_0_16px_rgba(255,255,255,0.28)]"
                  : ""
              }`}
            >
              <span
                className={`font-mono text-[9.5px] font-semibold leading-none tracking-[0.08em] ${
                  d.isToday ? "text-[#07080b]/65" : "text-neutral-400/80"
                }`}
              >
                {d.label}
              </span>
              <span
                className={`text-[16px] leading-none tabular-nums ${
                  d.isToday
                    ? "font-bold text-[#07080b]"
                    : d.isOtherMonth
                      ? "font-normal text-neutral-500/70"
                      : d.isWeekend
                        ? "font-medium text-neutral-300/75"
                        : "font-medium text-neutral-100"
                }`}
              >
                {d.num}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Month Progress Hairline */}
      <div className="mt-2.5 h-[2px] w-full overflow-hidden rounded-full bg-white/[0.12]">
        <div
          className="h-full origin-left rounded-full bg-white/85"
          style={{ transform: `scaleX(${monthPct})` }}
        />
      </div>
    </motion.div>
  );
}

// D34: the privacy curtain. Opaque, over everything Jimmy can cover (the main
// process grows the window to the whole display while it's down).
// The next song's cover often arrives a poll after its title: keep the last one until then,
// rather than blank dots in between.
function useHeldArt(media) {
  const art = media?.art || null;
  const [held, setHeld] = useState(art);
  useEffect(() => {
    if (art) { setHeld(art); return undefined; }
    const t = setTimeout(() => setHeld(null), media ? 4000 : 600);
    return () => { clearTimeout(t); };
  }, [art, media]);
  return art || (media ? held : null);
}

export default function Curtain({ why, busy, audioRef, media: now, weather }) {
  const art = useHeldArt(now);
  const media = now && { ...now, art };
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
      {!accent && (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0"
          style={{ background: "radial-gradient(ellipse at center, rgba(56,189,248,0.06), transparent 58%)" }}
        />
      )}
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.12, duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
        className="relative z-10 text-center"
      >
        <div
          aria-hidden
          className="pointer-events-none absolute -inset-x-24 -inset-y-12 -z-10"
          style={{
            background: "radial-gradient(ellipse at center, rgba(7,8,11,0.84) 0%, rgba(7,8,11,0.46) 48%, rgba(7,8,11,0) 76%)",
          }}
        />
        <EyeOff size={30} className="mx-auto text-neutral-200 drop-shadow-[0_2px_10px_rgba(0,0,0,0.85)]" />
        <div className="mt-3 text-[16px] font-medium text-neutral-100 drop-shadow-[0_2px_12px_rgba(0,0,0,0.9)]">
          Privacy curtain
        </div>
        <div className="mt-1 flex items-center justify-center gap-1.5 text-[13px] text-neutral-400 drop-shadow-[0_2px_10px_rgba(0,0,0,0.9)]">
          {busy && <Loader2 size={13} className="animate-spin text-sky-300" />}
          {why}
        </div>
      </motion.div>

      <AnimatePresence>
        {media && media.title && (
          <MediaCard key="media" media={media} audioRef={audioRef} />
        )}
      </AnimatePresence>

      <AnimatePresence>
        <AmbientCard key="ambient-card" weather={weather} />
      </AnimatePresence>
    </motion.div>
  );
}
