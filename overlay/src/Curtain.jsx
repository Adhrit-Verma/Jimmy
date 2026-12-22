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

// 2.2.5: the GPU draws the dots. One point per dot, all its maths in the vertex shader; the canvas
// version filled ~6,000 arcs one by one and held the curtain at ~98 of 165 frames a second. The
// resting grid is a CSS background, which is also what's left where there is no WebGL.
const MAX_WAVES = 10;             // a wave lives 2.1 s and beats are >= 220 ms apart: none is cut short
const VERT = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
uniform sampler2D uFrom, uTo;     // rows 0..n: colour + mask; rows n..2n: luma
uniform ivec2 uGrid; uniform vec2 uSize; uniform float uX0, uDpr, uMix, uEnergy, uVis, uHigh, uStill;
uniform vec3 uPhase, uTint; uniform vec4 uWave[${MAX_WAVES}];   // x, y, front, strength
out vec4 vCol; out float vR, vS;
const vec3 VIOLET = vec3(${JIMMY_VIOLET.join(".,")}.) / 255.;
void main() {
  ivec2 c = ivec2(gl_VertexID % uGrid.x, gl_VertexID / uGrid.x);
  vec2 p = vec2(uX0, ${GAP / 2}.) + vec2(c) * ${GAP}.;
  vec4 a = texelFetch(uFrom, c, 0), b = texelFetch(uTo, c, 0);
  float mask = mix(a.a, b.a, uMix);
  vec3 art = mask > 0. ? mix(a.rgb * a.a, b.rgb * b.a, uMix) / mask : vec3(0.);
  ivec2 lc = c + ivec2(0, uGrid.y);
  float luma = mix(texelFetch(uFrom, lc, 0).r, texelFetch(uTo, lc, 0).r, uMix);
  float lit = smoothstep(.01, .06, luma);
  float alpha, r; vec3 col; vec2 push = vec2(0.);
  if (uStill > .5) {
    float v = mask * (.25 + .75 * luma);
    alpha = min(.85, v) * lit; r = .9 + v * 2.4; col = art;
  } else {
    float harmonic = sin(length(p - vec2(70., uSize.y - 66.)) * .016 - uPhase.x + uHigh * 2.) * .5 + .5;
    float cross = sin(p.x * .011 + uPhase.y) * cos(p.y * .011 - uPhase.z) * .5 + .5;
    float shimmer = (harmonic * .6 + cross * .4) * uEnergy, ripple = 0.;
    for (int i = 0; i < ${MAX_WAVES}; i++) {
      vec4 w = uWave[i];
      if (w.w <= 0.) continue;
      vec2 o = p - w.xy; float d = length(o), q = (d - w.z) / 96.;
      if (abs(q) > 2.4) continue;
      float rw = exp(-q * q) * w.w;
      ripple += rw;
      if (d > 1.) push += o * rw * 3.2 / d;
    }
    // calmer under the three lockups, so the text stays legible
    float cn = length((p - uSize * .5 - vec2(0., 4.)) / vec2(170., 56.));
    float clear = cn >= 1. ? 1. : .22 + .78 * cn * cn;
    float bl = length(max(vec2(0.), vec2(p.x - 40., uSize.y - 36. - p.y)) / vec2(365., 115.));
    if (bl < 1.) clear = min(clear, .08 + .92 * bl * bl);
    float br = length(max(vec2(0.), uSize - vec2(40., 36.) - p) / vec2(475., 160.));
    if (br < 1.) clear = min(clear, .06 + .94 * br * br);
    // colours slide into each other; a hard switch made single dots flicker
    float wing = min(1., shimmer * .44 + ripple * .88), curve = pow(luma, .7);
    vec3 wingCol = mix(VIOLET, uTint, max(smoothstep(.3, .8, ripple / (shimmer + .001)), smoothstep(.5, .74, harmonic)));
    float artE = mix(wing * .22, min(1., (shimmer * .95 + ripple * 1.15) * (.32 + .9 * curve)), lit);
    float e = mix(wing, artE, mask) * clear * uVis;
    alpha = min(.97, pow(e, .83) * .97) * smoothstep(.004, .02, e);
    r = .85 + e * mix(2.05, 1.35 + 2.2 * curve, mask);
    col = mix(wingCol, min(vec3(1.), art + min(.15, ripple * .11 * uVis)), mask * lit);
    push *= (1. - mask * .55) * uVis;
  }
  vec2 q = (p + push) / uSize * 2. - 1.;
  vR = r * uDpr; vS = ceil(vR * 2. + 2.);
  gl_PointSize = vS;
  gl_Position = alpha <= .004 ? vec4(2., 2., 2., 1.) : vec4(q.x, -q.y, 0., 1.);
  vCol = vec4(col * alpha, alpha);
}`;
const FRAG = `#version 300 es
precision highp float;
in vec4 vCol; in float vR, vS; out vec4 o;
void main() { o = vCol * clamp(vR + .5 - length(gl_PointCoord - .5) * vS, 0., 1.); }`;

function makeGl(cv) {
  const gl = cv.getContext("webgl2", { alpha: true, antialias: false, depth: false, stencil: false });
  if (!gl || gl.isContextLost()) return null;
  const prog = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]]) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    gl.attachShader(prog, sh);
  }
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    console.error("curtain dots:", gl.getProgramInfoLog(prog) || gl.getShaderInfoLog(gl.getAttachedShaders(prog)[0]));
    return null;
  }
  gl.useProgram(prog);
  gl.bindVertexArray(gl.createVertexArray());
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  const u = {};
  for (const n of ["uFrom", "uTo", "uGrid", "uSize", "uX0", "uDpr", "uMix", "uEnergy", "uVis", "uHigh", "uStill", "uPhase", "uTint", "uWave"])
    u[n] = gl.getUniformLocation(prog, n);
  const tex = [0, 1].map((i) => {
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + i);
    gl.bindTexture(gl.TEXTURE_2D, t);
    for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, p, gl.NEAREST);
    return t;
  });
  gl.uniform1i(u.uFrom, 0);
  gl.uniform1i(u.uTo, 1);
  return { gl, u, tex };
}

// The cover as one texel per dot: colour + mask, then (below) its luma. 2x2 samples per dot, the
// brightest weighted 62 %, keep fine lines and lettering.
function artGrid(img, W, H, x0, cols, rows) {
  const out = new Uint8Array(cols * rows * 8);
  if (!img) return out;
  const c = document.createElement("canvas");
  const w = c.width = cols * 2, h = c.height = rows * 2;
  const sc = c.getContext("2d", { willReadFrequently: true });
  // full width, unstretched, aligned to the top; what overflows below is cropped
  const artH = (W * (img.naturalHeight || 1)) / (img.naturalWidth || 1);
  const artY = artH < H ? (H - artH) / 2 : 0;
  sc.drawImage(img, (-x0 / GAP + 0.5) * 2, (artY / GAP) * 2, (W / GAP) * 2, (artH / GAP) * 2);
  const data = sc.getImageData(0, 0, w, h).data;
  const lumaAt = cols * rows * 4;
  for (let i = 0; i < cols * rows; i++) {
    const at = (Math.floor(i / cols) * 2 * w + (i % cols) * 2) * 4;
    const sum = [0, 0, 0, 0];
    let best = -1, peak = at;
    for (const p of [at, at + 4, at + w * 4, at + w * 4 + 4]) {
      for (let k = 0; k < 4; k++) sum[k] += data[p + k] / 4;
      const l = 0.2126 * data[p] + 0.7152 * data[p + 1] + 0.0722 * data[p + 2];
      if (l > best) { best = l; peak = p; }
    }
    if (sum[3] <= 5) continue;
    const [r, g, b, l] = tunePixelRgb(...[0, 1, 2].map((k) => Math.round(data[peak + k] * 0.62 + sum[k] * 0.38)));
    out.set([r, g, b, sum[3]], i * 4);
    out[lumaAt + i * 4] = l * 255;
  }
  return out;
}

// Pure dot-matrix audio visualizer (no background image layer): Jimmy's harmonic shimmer and beat
// ripples across the curtain, the cover art lit only where the sound passes through it.
function DotField({ audioRef, accent, playing, artUrl }) {
  const canvasRef = useRef(null);
  const reduced = useReducedMotion();
  const now = useRef({});
  now.current = { accent, playing };
  const artGridRef = useRef(null);       // (img | null) => cross-fade to it
  const artImg = useRef(null);

  useEffect(() => {
    let alive = true;
    const show = (img) => { if (alive) { artImg.current = img; artGridRef.current?.(img); } };
    if (!artUrl) { show(null); return undefined; }
    const img = new Image();
    img.src = artUrl;
    img.decode().then(() => show(img), () => show(null));
    return () => { alive = false; };
  }, [artUrl]);

  useEffect(() => {
    const cv = canvasRef.current;
    let g = cv && makeGl(cv);
    if (!g) return undefined;
    const FADE_MS = 900;
    let W = 0, H = 0, dpr = 1, cols = 0, rows = 0, x0 = 0, raf = 0;
    let from = null, to = null, fadeAt = -1e9, last = 0, beatAt = 0, vis = 0, tint = null, clean = false;
    const s = { level: 0, bass: 0, mid: 0, high: 0 };
    let waves = [];
    const waveBuf = new Float32Array(MAX_WAVES * 4);
    const fade = (t) => { const k = Math.min(1, (t - fadeAt) / FADE_MS); return k * k * (3 - 2 * k); };

    const upload = (i, grid) => {
      g.gl.activeTexture(g.gl.TEXTURE0 + i);
      g.gl.texImage2D(g.gl.TEXTURE_2D, 0, g.gl.RGBA, cols, rows * 2, 0, g.gl.RGBA, g.gl.UNSIGNED_BYTE, grid);
    };
    const draw = (t, energy) => {
      const { gl, u } = g;
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform1f(u.uMix, fade(t));
      gl.uniform1f(u.uEnergy, energy);
      gl.uniform1f(u.uVis, vis);
      gl.uniform1f(u.uHigh, s.high);
      gl.uniform1f(u.uStill, reduced ? 1 : 0);
      // wrapped here: the clock runs for days and a 32-bit sin() would start to stutter
      gl.uniform3fv(u.uPhase, [2.1, 1.4, 1.1].map((k) => (t * 0.0022 * k) % (Math.PI * 2)));
      gl.uniform3fv(u.uTint, (tint || JIMMY_SKY).map((v) => v / 255));
      waveBuf.fill(0);
      waves.forEach((w, i) => {
        const p = (t - w.t0) / w.dur;
        waveBuf.set([70, H - 66, (1 - (1 - p) ** 2.2) * Math.hypot(W, H) * 1.06, (1 - p) * w.k], i * 4);
      });
      gl.uniform4fv(u.uWave, waveBuf);
      gl.drawArrays(gl.POINTS, 0, cols * rows);
    };
    const size = () => {
      // the display, not the window: the window grows over the taskbar as the curtain comes down,
      // and following that rebuilt everything in the middle of the fade
      const w = window.screen.width, h = window.screen.height, d = Math.min(window.devicePixelRatio || 1, 1.5);
      if (w === W && h === H && d === dpr && cols) return;
      W = w; H = h; dpr = d;
      x0 = (W % GAP) / 2;
      cols = Math.ceil((W - x0) / GAP);
      rows = Math.ceil((H - GAP / 2) / GAP);
      setup();
    };
    const setup = () => {
      cv.width = Math.round(W * dpr);
      cv.height = Math.round(H * dpr);
      const { gl, u } = g;
      gl.viewport(0, 0, cv.width, cv.height);
      gl.uniform2i(u.uGrid, cols, rows);
      gl.uniform2f(u.uSize, W, H);
      gl.uniform1f(u.uX0, x0);
      gl.uniform1f(u.uDpr, dpr);
      from = to = artGrid(artImg.current, W, H, x0, cols, rows);
      upload(0, from);
      upload(1, to);
      clean = false;
      if (reduced) draw(0, 0);
    };
    artGridRef.current = (img) => {
      if (!g) return;
      const t = performance.now(), k = fade(t);
      from = k < 1 ? to.map((v, i) => from[i] + (v - from[i]) * k) : to;    // from what's on screen now
      to = artGrid(img, W, H, x0, cols, rows);
      upload(0, from);
      upload(1, to);
      fadeAt = reduced ? -1e9 : t;
      if (reduced) draw(t, 0);
    };

    const frame = (t) => {
      raf = requestAnimationFrame(frame);
      if (!g) return;
      const dt = Math.min(100, t - (last || t));
      last = t;
      // ms to cover ~63 % of the way: the same motion at 60 and at 165 frames a second
      const ease = (v, target, up, down = up) => v + (target - v) * (1 - Math.exp(-dt / (target > v ? up : down)));
      const a = audioRef?.current || {};
      // The meter's frames come every 40 ms while there's sound: an old one is silence, not a
      // level frozen at its last value. No word from it at all while music plays: move anyway.
      const age = a.at ? t - a.at : Infinity;
      const live = !!a.active && age < 400;
      const idle = !live && now.current.playing && age > 1500;
      const pick = (v, base, amp, speed, off) => (live ? v || 0 : idle ? base + amp * Math.sin(t * speed + off) : 0);
      s.level = ease(s.level, pick(a.level, 0.28, 0.1, 0.0028, 0), 80, 220);
      s.bass = ease(s.bass, pick(a.bass, 0.28, 0.08, 0.0042, 0), 60, 180);
      s.mid = ease(s.mid, pick(a.mid, 0.2, 0.08, 0.0031, 1.2), 80, 220);
      s.high = ease(s.high, pick(a.high, 0.14, 0.06, 0.0055, 2.4), 450);      // moves the rings: slowly
      vis = ease(vis, live || idle ? 1 : 0, 220, 420);
      if (vis < 0.002 && !live && !idle) vis = 0;
      const want = now.current.accent || JIMMY_SKY;
      tint = tint ? tint.map((v, i) => ease(v, want[i], 330)) : [...want];

      waves = waves.filter((w) => t - w.t0 < w.dur);
      if ((live && a.beat && t - beatAt > 220) || (idle && t - beatAt > 1750)) {
        beatAt = t;
        if (waves.length < MAX_WAVES) waves.push({ t0: t, dur: 2100, k: live ? Math.min(1, 0.58 + s.bass * 0.65) : 0.66 });
      }
      if (!vis) {                         // silence: nothing is lit, so nothing is drawn
        if (!clean) { g.gl.clear(g.gl.COLOR_BUFFER_BIT); clean = true; }
        return;
      }
      clean = false;
      draw(t, Math.min(1, s.level * 0.92 + s.mid * 0.52));
    };

    // The GPU can take the context away (sleep, a driver reset, switching graphics cards).
    const lost = (e) => { e.preventDefault(); g = null; };
    const restored = () => { g = makeGl(cv); if (g) setup(); };
    size();
    window.addEventListener("resize", size);
    cv.addEventListener("webglcontextlost", lost);
    cv.addEventListener("webglcontextrestored", restored);
    if (!reduced) raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      artGridRef.current = null;
      window.removeEventListener("resize", size);
      cv.removeEventListener("webglcontextlost", lost);
      cv.removeEventListener("webglcontextrestored", restored);
    };
  }, [audioRef, reduced]);

  return (
    <div aria-hidden className="pointer-events-none absolute left-0 top-0 h-screen w-screen overflow-hidden"
      style={{
        backgroundImage: "radial-gradient(circle, rgba(255,255,255,0.075) 0.6px, transparent 1.35px)",
        backgroundSize: `${GAP}px ${GAP}px`,
        backgroundPosition: `${(window.screen.width % GAP) / 2 - GAP / 2}px 0`,
      }}>
      <canvas ref={canvasRef} className="absolute left-0 top-0"
        style={{ width: window.screen.width, height: window.screen.height }} />
    </div>
  );
}

// 4-bar equalizer responding live to Curtain audio bands (no React re-render per frame).
function LiveEq({ audioRef, color, active }) {
  const barsRef = useRef([]);
  const reduced = useReducedMotion();
  useEffect(() => {
    if (!active || reduced) return undefined;
    let rafId = 0;
    let last = 0;
    const smooth = [0.22, 0.3, 0.25, 0.18];
    const tick = (now) => {
      const k = 1 - Math.exp(-Math.min(100, now - (last || now)) / 70);     // by time, not by frame
      last = now;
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
        smooth[i] += (Math.min(1, targets[i]) - smooth[i]) * k;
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

  // A poll's position is up to a second old: only a real seek moves the bar, not every poll.
  useEffect(() => { setPos(Number(media.position_s) || 0); }, [media.title, media.artist]);
  useEffect(() => {
    const at = Number(media.position_s) || 0;
    setPos((p) => (Math.abs(p - at) > 2.5 ? at : p));
  }, [media.position_s]);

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
          background: "radial-gradient(farthest-side at 0% 100%, rgba(7,8,11,0.97) 0%, rgba(7,8,11,0.8) 55%, rgba(7,8,11,0) 100%)",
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
          background: "radial-gradient(farthest-side at 100% 100%, rgba(7,8,11,0.97) 0%, rgba(7,8,11,0.82) 60%, rgba(7,8,11,0) 100%)",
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
            background: "radial-gradient(farthest-side, rgba(7,8,11,0.84) 0%, rgba(7,8,11,0.46) 60%, rgba(7,8,11,0) 100%)",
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
