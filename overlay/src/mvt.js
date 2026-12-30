// D92: a vector map tile (Mapbox Vector Tile, protobuf) into shapes a canvas can draw. Only what
// Jimmy's map paints; anything else in the tile is skipped. No library: the format is this small.
const text = new TextDecoder();

class Reader {
  constructor(b, p = 0, end = b.length) { this.b = b; this.p = p; this.end = end; }
  varint() {
    let v = 0, mul = 1, byte;
    do { byte = this.b[this.p++]; v += (byte & 127) * mul; mul *= 128; } while (byte > 127 && this.p < this.end);
    return v;
  }
  sub() { const n = this.varint(), r = new Reader(this.b, this.p, Math.min(this.end, this.p + n)); this.p += n; return r; }
  string() { const r = this.sub(); return text.decode(this.b.subarray(r.p, r.end)); }
  packed() { const r = this.sub(), out = []; while (r.p < r.end) out.push(r.varint()); return out; }
  // on(field) reads the field it wants, or returns false to have it skipped.
  each(on) {
    while (this.p < this.end) {
      const key = this.varint(), t = key & 7;
      if (on(key >> 3) !== false) continue;
      if (t === 0) this.varint(); else if (t === 1) this.p += 8; else if (t === 2) { const n = this.varint(); this.p += n; }
      else if (t === 5) this.p += 4; else this.p = this.end;
    }
  }
}

function value(r) {
  let v = null;
  const dv = new DataView(r.b.buffer, r.b.byteOffset);
  r.each((f) => {
    if (f === 1) v = r.string();
    else if (f === 2) { v = dv.getFloat32(r.p, true); r.p += 4; }
    else if (f === 3) { v = dv.getFloat64(r.p, true); r.p += 8; }
    else if (f === 4 || f === 5) v = r.varint();
    else if (f === 6) { const n = r.varint(); v = n % 2 ? -(n + 1) / 2 : n / 2; }
    else if (f === 7) v = !!r.varint();
    else return false;
  });
  return v;
}

// Geometry commands -> lines of [x0, y0, x1, y1, …] in tile units.
function shape(cmds) {
  const out = [];
  let x = 0, y = 0, line = null;
  for (let i = 0; i < cmds.length;) {
    const c = cmds[i++], op = c & 7;
    if (op === 7) { if (line) line.push(line[0], line[1]); continue; }
    for (let k = c >> 3; k > 0 && i + 1 < cmds.length; k--) {
      const a = cmds[i++], b = cmds[i++];
      x += (a >> 1) ^ -(a & 1); y += (b >> 1) ^ -(b & 1);
      if (op === 1) { line = [x, y]; out.push(line); } else line?.push(x, y);
    }
  }
  return out;
}

/** [{layer, extent, type (1 point, 2 line, 3 area), tags, lines}] for the layers in the Set `want`. */
export function decode(buf, want) {
  const out = [];
  const tile = new Reader(buf);
  tile.each((f) => {
    if (f !== 3) return false;
    const r = tile.sub(), keys = [], values = [], raw = [];
    let name = "", extent = 4096;
    r.each((g) => {
      if (g === 1) name = r.string();
      else if (g === 2) raw.push(r.sub());
      else if (g === 3) keys.push(r.string());
      else if (g === 4) values.push(value(r.sub()));
      else if (g === 5) extent = r.varint();
      else return false;
    });
    if (!want.has(name)) return;
    for (const q of raw) {
      let type = 0, tags = [], geom = [];
      q.each((g) => {
        if (g === 2) tags = q.packed(); else if (g === 3) type = q.varint(); else if (g === 4) geom = q.packed(); else return false;
      });
      const t = {};
      for (let i = 0; i + 1 < tags.length; i += 2) t[keys[tags[i]]] = values[tags[i + 1]];
      out.push({ layer: name, extent, type, tags: t, lines: shape(geom) });
    }
  });
  return out;
}
