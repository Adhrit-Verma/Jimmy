import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { decode } from "./mvt.js";

// D92: Jimmy's own map, on a canvas: vector tiles from OpenFreeMap, painted in Jimmy's dark
// surfaces. Moving only transforms the last painting (the compositor's work, no drawing); it's
// painted again when you've moved past its margin, zoomed enough, or stopped. Pins are elements,
// so they can be read, focused and pressed.
const bridge = window.jimmy;
const TILE = 512, MAX_TILE_Z = 14, MIN_Z = 2, MAX_Z = 18.5, EDGE = 220;        // EDGE: painted beyond the view, px
const FONT = '"Segoe UI Variable Text", "Segoe UI", sans-serif';
const BG = "#0d0f13";

export const toXY = (lon, lat) => {
  const s = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
  return [lon / 360 + 0.5, 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)];
};
const scale = (z) => TILE * 2 ** z;
const ease = (t) => 1 - (1 - t) ** 3;

// --- tiles ---
const LAYERS = new Set(["water", "landcover", "park", "landuse", "waterway", "boundary", "building", "transportation", "transportation_name",
  "place", "water_name", "poi", "aeroway"]);
const ROADS = [["path", 0.55, "#23262e", 14], ["service", 0.9, "#1f222a", 14], ["minor", 1.6, "#2a2e38", 12.5], ["rail", 0.7, "#343843", 11.5],
  ["tertiary", 2.2, "#333845", 11], ["secondary", 2.8, "#3d4353", 9], ["primary", 3.5, "#495167", 7.5], ["trunk", 4, "#566079", 5.5], ["motorway", 4.4, "#65718f", 4.5]];
const RANK = { country: 0, state: 2, city: 1, town: 3, suburb: 4, village: 5, quarter: 6, neighbourhood: 7, hamlet: 8, island: 4 };
const FROM_Z = { country: 2, state: 5, city: 4, town: 8.5, suburb: 11.5, village: 11, quarter: 13, neighbourhood: 13.5, hamlet: 13, island: 9 };
const cache = new Map();                                    // "z/x/y" -> tile | "wait" | null (nothing there)

function build(buf) {
  const t = { fills: {}, lines: {}, labels: [], extent: 4096 };
  const add = (into, key, f) => {
    const path = (into[key] ||= new Path2D());
    for (const l of f.lines) {
      path.moveTo(l[0], l[1]);
      for (let i = 2; i < l.length; i += 2) path.lineTo(l[i], l[i + 1]);
    }
  };
  for (const f of decode(buf, LAYERS)) {
    const { layer, tags } = f, name = tags["name:en"] || tags["name:latin"] || tags.name;
    t.extent = f.extent;
    if (layer === "water") add(t.fills, "water", f);
    else if (layer === "park") add(t.fills, "green", f);
    else if (layer === "landcover") { if (["wood", "grass", "wetland", "farmland"].includes(tags.class)) add(t.fills, "green", f); else if (tags.class === "sand") add(t.fills, "sand", f); }
    else if (layer === "landuse") { if (tags.class === "residential") add(t.fills, "town", f); }
    else if (layer === "aeroway") { if (f.type === 3) add(t.fills, "town", f); else add(t.lines, "tertiary", f); }
    else if (layer === "building") add(t.fills, "building", f);
    else if (layer === "waterway") add(t.lines, "waterway", f);
    else if (layer === "boundary") { if (tags.admin_level <= 4 && !tags.maritime) add(t.lines, tags.admin_level <= 2 ? "border" : "state", f); }
    else if (layer === "transportation") {
      const k = tags.class === "track" || tags.class === "path" ? "path" : ["transit", "rail"].includes(tags.class) ? "rail" : tags.class;
      if (f.type === 2 && ROADS.some((r) => r[0] === k)) add(t.lines, k, f);
    } else if (!name) continue;
    else if (layer === "transportation_name") {
      const l = f.lines.reduce((a, b) => (b.length > (a?.length || 0) ? b : a), null);
      if (l) t.labels.push({ kind: "road", name, line: l, rank: 20 + ["motorway", "trunk", "primary", "secondary"].indexOf(tags.class) });
    } else if (f.lines[0]) {
      const kind = layer === "place" ? tags.class : layer === "poi" ? "poi" : "water";
      if (kind in FROM_Z || kind === "poi" || kind === "water") t.labels.push({ kind, name, x: f.lines[0][0], y: f.lines[0][1],
        rank: (RANK[kind] ?? (kind === "water" ? 9 : 30)) * 100 + (tags.rank || 50) });
    }
  }
  return t;
}

function tile(z, x, y, onLoad) {
  const n = 2 ** z, key = `${z}/${((x % n) + n) % n}/${y}`;
  const got = cache.get(key);
  if (got !== undefined) return got === "wait" ? null : got;
  cache.set(key, "wait");
  if (cache.size > 260) for (const k of [...cache.keys()].slice(0, 60)) cache.delete(k);
  bridge?.tile(z, ((x % n) + n) % n, y).then((buf) => {
    let t = null;
    try { t = buf ? build(new Uint8Array(buf)) : null; } catch { /* a broken tile stays empty */ }
    if (buf === undefined) cache.delete(key); else cache.set(key, t);           // undefined: offline, ask again later
    onLoad();
  });
  return null;
}

// --- painting ---
function drawTile(ctx, t, z, k) {                             // k: px per tile unit
  const fill = (key, c) => { if (t.fills[key]) { ctx.fillStyle = c; ctx.fill(t.fills[key], "evenodd"); } };
  const line = (key, c, w, dash = []) => {
    if (!t.lines[key]) return;
    ctx.strokeStyle = c; ctx.lineWidth = w / k; ctx.setLineDash(dash.map((d) => d / k)); ctx.stroke(t.lines[key]);
  };
  fill("town", "#11141a"); fill("green", "#111c19"); fill("sand", "#1b1a16"); fill("water", "#0c2233");
  ctx.lineCap = ctx.lineJoin = "round";
  line("waterway", "#12304a", Math.max(0.6, 1.2 * 2 ** ((z - 13) * 0.6)));
  if (z > 13.6) fill("building", "#181b22");
  for (const [key, base, c, from] of ROADS) {
    if (z < from) continue;
    const w = Math.max(0.5, base * 2 ** ((z - 14) * 0.72));
    if (key === "rail") line(key, c, w, [5, 3]);
    else { if (w > 2.4) line(key, BG, w + 2); line(key, c, w); }
  }
  line("state", "#333947", 0.9, [4, 4]); line("border", "#525b70", 1.2);
  ctx.setLineDash([]);
}

function drawLabels(ctx, spots, w, h, busy) {
  const taken = busy.slice();
  const free = (b) => b[0] > 2 && b[1] > 2 && b[2] < w - 2 && b[3] < h - 2 && !taken.some((o) => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1]);
  const seen = {};
  ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.lineJoin = "round";
  for (const s of spots.sort((a, b) => a.rank - b.rank)) {
    if ((seen[s.kind + s.name] || 0) >= (s.kind === "road" ? 2 : 1)) continue;
    const [size, weight, color] = s.kind === "country" ? [13, 600, "#aab2c2"] : s.kind === "city" ? [14, 600, "#dfe4ec"] : s.kind === "state" ? [11.5, 500, "#7d8698"]
      : s.kind === "town" ? [12.5, 500, "#bcc4d1"] : s.kind === "water" ? [11, 400, "#4d86ad"] : s.kind === "road" ? [10.5, 400, "#8a93a5"]
        : s.kind === "poi" ? [10.5, 400, "#8f98a8"] : [11, 500, "#939cac"];
    ctx.font = `${weight} ${size}px ${FONT}`;
    const tw = ctx.measureText(s.name).width;
    if (s.kind === "road" && s.len < tw * 1.15) continue;
    const c = Math.abs(Math.cos(s.a || 0)), n = Math.abs(Math.sin(s.a || 0)), bw = tw * c + size * n + 10, bh = tw * n + size * c + 8;
    const box = [s.x - bw / 2, s.y - bh / 2, s.x + bw / 2, s.y + bh / 2];
    if (!free(box)) continue;
    taken.push(s.kind === "poi" || s.kind === "road" ? [box[0] - 24, box[1] - 10, box[2] + 24, box[3] + 10] : box);
    seen[s.kind + s.name] = (seen[s.kind + s.name] || 0) + 1;
    ctx.save();
    ctx.translate(s.x, s.y); ctx.rotate(s.a || 0);
    ctx.strokeStyle = "rgba(11,13,17,0.92)"; ctx.lineWidth = 3.2; ctx.strokeText(s.name, 0, 0);
    ctx.fillStyle = color; ctx.fillText(s.name, 0, 0);
    ctx.restore();
  }
}

/** pins: [{key, lon, lat, label, n?, tone: "stop"|"me"|"place", on?}]; line: [[lon, lat]…]; ends: true, dots from the road to the first and last pin. ref: fit(points), look(lon, lat, z). */
const MapCanvas = forwardRef(function MapCanvas({ pins = [], line = null, ends = false, inset = 0, onPin }, ref) {
  const box = useRef(null), canvas = useRef(null), layer = useRef(null);
  const st = useRef({ x: 0.7155, y: 0.4567, z: 4.3, painted: null, w: 0, h: 0 });     // the middle of the view, 0..1
  const props = useRef({});
  props.current = { pins, line, ends, inset };
  const m = useRef(null);

  if (!m.current) {
    const s = st.current;
    let raf = 0, timer = 0, flight = 0;
    const clamp = () => { s.z = Math.max(MIN_Z, Math.min(MAX_Z, s.z)); s.y = Math.max(0.02, Math.min(0.98, s.y)); };
    const screen = (x, y) => [(x - s.x) * scale(s.z) + s.w / 2, (y - s.y) * scale(s.z) + s.h / 2];
    const place = () => {                                  // the cheap part, every frame while moving
      const p = s.painted, c = canvas.current;
      if (p && c) {
        const k = 2 ** (s.z - p.z);
        c.style.transform = `translate(${(p.x - s.x) * scale(s.z) + s.w / 2 - (c.clientWidth / 2) * k}px, ${(p.y - s.y) * scale(s.z) + s.h / 2 - (c.clientHeight / 2) * k}px) scale(${k})`;
      }
      for (const el of layer.current?.children || []) {
        const [x, y] = screen(Number(el.dataset.x), Number(el.dataset.y));
        el.style.transform = `translate(${x}px, ${y}px)`;
      }
    };
    const paint = () => {
      const c = canvas.current;
      if (!c || !s.w) return;
      const dpr = window.devicePixelRatio || 1, W = s.w + 2 * EDGE, H = s.h + 2 * EDGE;
      if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) {
        c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); c.style.width = `${W}px`; c.style.height = `${H}px`;
      }
      const ctx = c.getContext("2d");
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = BG; ctx.fillRect(0, 0, W, H);
      const tz = Math.max(0, Math.min(MAX_TILE_Z, Math.floor(s.z + 0.15))), n = 2 ** tz, size = scale(s.z) / n;
      const X = (x) => (x - s.x) * scale(s.z) + W / 2, Y = (y) => (y - s.y) * scale(s.z) + H / 2;
      const spots = [];
      for (let ty = Math.max(0, Math.floor((s.y - H / 2 / scale(s.z)) * n)); ty <= Math.min(n - 1, Math.floor((s.y + H / 2 / scale(s.z)) * n)); ty++) {
        for (let tx = Math.floor((s.x - W / 2 / scale(s.z)) * n); tx <= Math.floor((s.x + W / 2 / scale(s.z)) * n); tx++) {
          const have = cache.get(`${tz}/${((tx % n) + n) % n}/${ty}`);
          let t = s.flying ? (have === "wait" ? null : have) : tile(tz, tx, ty, later), up = 0;     // passing over: only what's here already
          while (!t && up < 4 && tz - up > 0) {             // not here yet: a coarser one, cut to this square
            up += 1;
            const got = cache.get(`${tz - up}/${(((tx >> up) % 2 ** (tz - up)) + 2 ** (tz - up)) % 2 ** (tz - up)}/${ty >> up}`);
            if (got && got !== "wait") t = got;
          }
          if (!t) continue;
          const left = X(tx / n), top = Y(ty / n), big = size * 2 ** up, k = big / t.extent;
          const ox = left - (tx - ((tx >> up) << up)) * size, oy = top - (ty - ((ty >> up) << up)) * size;
          ctx.save();
          ctx.beginPath(); ctx.rect(left - 0.3, top - 0.3, size + 0.6, size + 0.6); ctx.clip();
          ctx.translate(ox, oy); ctx.scale(k, k);
          drawTile(ctx, t, s.z, k);
          ctx.restore();
          if (up) continue;
          for (const l of t.labels) {
            if (l.kind === "road" ? s.z < 13 : l.kind === "poi" ? s.z < 15.6 : s.z < (FROM_Z[l.kind] ?? 9)) continue;
            if (l.kind === "country" && s.z > 7 || l.kind === "state" && s.z > 9 || l.kind === "city" && s.z > 14.5) continue;
            if (l.kind !== "road") {
              if (l.x >= 0 && l.y >= 0 && l.x < t.extent && l.y < t.extent) spots.push({ ...l, x: ox + l.x * k, y: oy + l.y * k });
              continue;
            }
            let best = null;                                // the road's longest nearly straight piece
            for (let i = 0; i + 3 < l.line.length; i += 2) {
              const [ax, ay] = [l.line[i], l.line[i + 1]];
              let j = i + 2;
              const a0 = Math.atan2(l.line[j + 1] - ay, l.line[j] - ax);
              while (j + 3 < l.line.length && Math.abs(Math.atan2(l.line[j + 3] - l.line[j + 1], l.line[j + 2] - l.line[j]) - a0) < 0.28) j += 2;
              const len = Math.hypot(l.line[j] - ax, l.line[j + 1] - ay) * k;
              if (!best || len > best.len) best = { len, x: ox + ((ax + l.line[j]) / 2) * k, y: oy + ((ay + l.line[j + 1]) / 2) * k, a: Math.atan2(l.line[j + 1] - ay, l.line[j] - ax) };
            }
            if (best) spots.push({ ...l, ...best, a: best.a > Math.PI / 2 ? best.a - Math.PI : best.a < -Math.PI / 2 ? best.a + Math.PI : best.a });
          }
        }
      }
      const { line: way, pins: ps, ends: door } = props.current;
      if (way?.length > 1) {
        const path = new Path2D();
        way.forEach(([lon, lat], i) => { const [x, y] = toXY(lon, lat); if (i) path.lineTo(X(x), Y(y)); else path.moveTo(X(x), Y(y)); });
        ctx.lineCap = ctx.lineJoin = "round";
        for (const [c2, w2] of [["rgba(56,189,248,0.16)", 13], ["#0b1a26", 7.5], ["#38bdf8", 4.2]]) { ctx.strokeStyle = c2; ctx.lineWidth = w2; ctx.stroke(path); }
        if (door && ps.length > 1) {                                   // D97: from the nearest street to the door, on foot
          const feet = new Path2D();
          for (const [p, q] of [[ps[0], way[0]], [ps.at(-1), way.at(-1)]]) { const a = toXY(p.lon, p.lat), b = toXY(...q); feet.moveTo(X(a[0]), Y(a[1])); feet.lineTo(X(b[0]), Y(b[1])); }
          ctx.setLineDash([0.1, 7]); ctx.strokeStyle = "#7dd3fc"; ctx.lineWidth = 3.4; ctx.stroke(feet); ctx.setLineDash([]);
        }
      }
      drawLabels(ctx, spots, W, H, ps.map((p) => { const [x, y] = toXY(p.lon, p.lat); return [X(x) - 15, Y(y) - 15, X(x) + 15, Y(y) + 15]; }));
      s.painted = { x: s.x, y: s.y, z: s.z };
      place();
    };
    const later = () => { if (!timer) timer = setTimeout(() => { timer = 0; paint(); }, 60); };       // tiles arrive in bursts
    let rest = 0;
    const moved = () => {
      clamp();
      if (!raf) raf = requestAnimationFrame(() => {
        raf = 0;
        place();
        const p = s.painted;
        if (!p || Math.abs(s.z - p.z) > 0.55 || Math.max(Math.abs(p.x - s.x), Math.abs(p.y - s.y)) * scale(s.z) > EDGE * 0.7) paint();
      });
      clearTimeout(rest);
      rest = setTimeout(paint, 110);
    };
    const fly = (x, y, z) => {
      cancelAnimationFrame(flight); s.flying = false;
      const from = { x: s.x, y: s.y, z: s.z }, still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      // Another city, or a whole country closer: straight there. Gliding painted every zoom on the way and
      // fetched its tiles: 4 s and hundreds of requests for one trip.
      const far = Math.abs(z - s.z) > 3 || Math.hypot(x - s.x, y - s.y) * scale(Math.min(z, s.z)) > 3000;
      const go = (t0) => {
        const step = (now) => {
          const t = still || far ? 1 : Math.min(1, (now - t0) / 620), e = ease(t);
          s.z = from.z + (z - from.z) * e;
          const q = Math.abs(z - from.z) < 0.01 ? e : (2 ** (from.z - s.z) - 1) / (2 ** (from.z - z) - 1);   // as the scale goes, so the ground doesn't swim
          s.x = from.x + (x - from.x) * q; s.y = from.y + (y - from.y) * q;
          s.flying = t < 1;
          moved();
          if (t < 1) flight = requestAnimationFrame(step);
        };
        flight = requestAnimationFrame(step);
      };
      requestAnimationFrame(go);
    };
    const fit = (points) => {
      if (!s.w) { s.fit = points; return; }                 // no size yet: when it has one
      const xy = points.map((p) => (Array.isArray(p) ? toXY(p[0], p[1]) : toXY(p.lon, p.lat)));
      if (!xy.length) return;
      const [x0, x1] = [Math.min(...xy.map((p) => p[0])), Math.max(...xy.map((p) => p[0]))], [y0, y1] = [Math.min(...xy.map((p) => p[1])), Math.max(...xy.map((p) => p[1]))];
      const pad = 90, off = props.current.inset;
      const z = Math.min(15.5, Math.log2(Math.min((s.w - off - 2 * pad) / Math.max(1e-7, x1 - x0), (s.h - 2 * pad) / Math.max(1e-7, y1 - y0)) / TILE));
      fly((x0 + x1) / 2 - off / 2 / scale(z), (y0 + y1) / 2, z);
    };
    m.current = { s, screen, place, paint, moved, fly, fit, stop: () => { s.flying = false; cancelAnimationFrame(flight); cancelAnimationFrame(raf); clearTimeout(rest); clearTimeout(timer); timer = 0; raf = 0; } };
  }
  const map = m.current;
  useImperativeHandle(ref, () => ({ fit: map.fit, look: (lon, lat, z) => { const [x, y] = toXY(lon, lat); map.fly(x - props.current.inset / 2 / scale(z), y, z); },
    zoom: (by) => map.fly(map.s.x, map.s.y, Math.max(MIN_Z, Math.min(MAX_Z, map.s.z + by))) }), [map]);

  useEffect(() => { map.paint(); }, [map, line, pins]);
  useEffect(() => {
    const el = box.current, s = map.s;
    const ro = new ResizeObserver(() => { s.w = el.clientWidth; s.h = el.clientHeight; map.paint(); if (s.w && s.fit) { map.fit(s.fit); s.fit = null; } });
    ro.observe(el);
    let drag = null;
    const down = (e) => { if (e.button === 0 && !e.target.closest("button")) { map.stop(); drag = { px: e.clientX, py: e.clientY }; el.setPointerCapture(e.pointerId); el.style.cursor = "grabbing"; } };
    const move = (e) => {
      if (!drag) return;
      s.x -= (e.clientX - drag.px) / scale(s.z); s.y -= (e.clientY - drag.py) / scale(s.z);
      drag = { px: e.clientX, py: e.clientY };
      map.moved();
    };
    const up = () => { drag = null; el.style.cursor = ""; };
    const wheel = (e) => {
      e.preventDefault();
      map.stop();
      const r = el.getBoundingClientRect(), dx = e.clientX - r.left - s.w / 2, dy = e.clientY - r.top - s.h / 2;
      const before = scale(s.z);
      s.z = Math.max(MIN_Z, Math.min(MAX_Z, s.z - Math.max(-0.5, Math.min(0.5, e.deltaY / (e.ctrlKey ? 90 : 320)))));
      s.x += dx / before - dx / scale(s.z); s.y += dy / before - dy / scale(s.z);      // the point under the pointer stays
      map.moved();
    };
    el.addEventListener("pointerdown", down); el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up);
    el.addEventListener("wheel", wheel, { passive: false });
    return () => { ro.disconnect(); map.stop(); el.removeEventListener("pointerdown", down); el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up); el.removeEventListener("pointercancel", up); el.removeEventListener("wheel", wheel); };
  }, [map]);

  return (
    <div ref={box} className="absolute inset-0 cursor-grab touch-none overflow-hidden bg-[#0d0f13]">
      <canvas ref={canvas} aria-hidden className="absolute left-0 top-0 max-w-none origin-top-left will-change-transform" />
      <div ref={layer} className="absolute left-0 top-0">
        {pins.map((p) => {
          const [x, y] = toXY(p.lon, p.lat);
          return (
            <button key={p.key} type="button" data-x={x} data-y={y} onClick={() => onPin?.(p)} title={p.label} aria-label={p.label}
              className={`group absolute left-0 top-0 ${p.on ? "z-10" : ""}`}>
              {p.tone === "me" ? (
                <span className="absolute grid size-5 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-sky-400/25">
                  <span className="size-2.5 rounded-full bg-sky-300 shadow-[0_0_0_2px_#0d0f13]" /></span>
              ) : (
                <span className={`absolute grid -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full text-[11px] font-semibold tabular-nums shadow-[0_0_0_2px_#0d0f13,0_6px_14px_rgba(0,0,0,0.5)] transition-transform duration-150
                  ${p.on ? "size-7 bg-white text-neutral-900" : "size-6 bg-sky-500 text-white group-hover:scale-110"}`}>{p.n ?? ""}</span>
              )}
              {(p.on || p.tone === "end") && <span className="absolute left-5 top-0 max-w-52 -translate-y-1/2 truncate rounded-full bg-[#0d0f13]/90 px-2.5 py-1 text-[12px] font-medium text-neutral-100">{p.label}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
});
export default MapCanvas;
