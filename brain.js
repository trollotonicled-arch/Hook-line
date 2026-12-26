/* ======================================================================
   Hookline's brain.

   1. The map. taste-map.bin places about 46,000 artists so that artists the
      same people play sit close together. It was learned from public listening
      histories and playlists (see README), so a vote on one artist says
      something about thousands of others.
   2. The listener model. Each new song is compared with every song you've
      voted on through five lenses: artist map, same artist, genre, sound, era.
      Twelve Gaussian processes mix those lenses differently. After every vote
      they are scored on the guess they made before seeing it, and the ones
      that keep getting you right get the most say.
   3. The honesty layer. The final odds are corrected with your own track
      record, so "80%" should mean you keep about 8 in 10.

   Runs in a Web Worker in the app, and in Node for the tests.
   ====================================================================== */
(function (root) {
'use strict';
const sig = (z) => 1 / (1 + Math.exp(-z));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/* ---------- names ---------- */
function normName(s) {
  const raw = String(s || '').toLowerCase().trim();
  let t = raw.normalize('NFKD').replace(/\p{M}+/gu, '').normalize('NFKC');
  t = t.replace(/&/g, ' and ').replace(/['’`]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  if (t.startsWith('the ') && t.length > 4) t = t.slice(4);
  return t || raw;
}
const SPLIT = /\s*(?:,|&|\bfeat\.?|\bfeaturing\b|\bft\.?|\bwith\b|\bx\b|\/|\+)\s*/i;

/* ---------- the artist map ---------- */
class TasteMap {
  constructor(buf) {
    const dv = new DataView(buf), u8 = new Uint8Array(buf);
    if (String.fromCharCode(u8[0], u8[1], u8[2], u8[3]) !== 'HKL2') throw new Error('not a taste map');
    const n = dv.getUint32(4, true), d = dv.getUint32(8, true), nb = dv.getUint32(12, true), mb = dv.getUint32(16, true);
    let o = 24;
    const q = new Int8Array(buf, o, n * d); o += n * d;
    this.pop = new Uint8Array(buf, o, n); o += n;
    this.fresh = new Uint8Array(buf, o, n); o += n;
    const td = new TextDecoder();
    this.names = td.decode(new Uint8Array(buf, o, nb)).split('\n'); o += nb;
    this.meta = JSON.parse(td.decode(new Uint8Array(buf, o, mb)));
    if (this.names.length !== n) throw new Error('taste map is damaged');
    const X = new Float32Array(n * d);
    for (let i = 0; i < n; i++) {
      let s = 0; for (let j = 0; j < d; j++) s += q[i * d + j] * q[i * d + j];
      s = 1 / (Math.sqrt(s) || 1); for (let j = 0; j < d; j++) X[i * d + j] = q[i * d + j] * s;
    }
    this.n = n; this.d = d; this.X = X;
    this.index = new Map();
    for (let i = 0; i < n; i++) { const k = normName(this.names[i]); if (!this.index.has(k) || this.pop[i] > this.pop[this.index.get(k)]) this.index.set(k, i); }
    this.genres = {};
    for (const g in this.meta.genres) this.genres[g.toLowerCase()] = Float32Array.from(this.meta.genres[g]);
  }
  /* "Simon & Garfunkel" first, then "Simon"; "Drake feat. X" ends at Drake */
  find(artist) {
    const s = String(artist || '');
    let i = this.index.get(normName(s)); if (i !== undefined) return i;
    const parts = []; let rest = s, pos = 0, m;
    while ((m = SPLIT.exec(rest)) && parts.length < 6) { if (m[0].length === 0) break; pos += m.index; parts.push(pos); pos += m[0].length; rest = s.slice(pos); }
    for (let k = parts.length - 1; k >= 0; k--) { i = this.index.get(normName(s.slice(0, parts[k]))); if (i !== undefined) return i; }
    return -1;
  }
  vec(i) { return this.X.subarray(i * this.d, (i + 1) * this.d); }
  search(text, limit = 6) {
    const q = normName(text); if (q.length < 2) return [];
    const hits = [];
    for (const [k, i] of this.index) {
      const at = k.indexOf(q); if (at < 0 || (at > 0 && k[at - 1] !== ' ')) continue;
      hits.push([this.pop[i] + (k === q ? 400 : at === 0 ? 40 : 0), i]);
    }
    return hits.sort((a, b) => b[0] - a[0]).slice(0, limit).map((h) => ({ i: h[1], name: this.names[h[1]] }));
  }
}
const FAMILY_GENRE = { pop: 'pop', rock: 'rock', indie: 'alternative', hiphop: 'hip-hop/rap', rnb: 'r&b/soul', electronic: 'electronic', heavy: 'metal', folk: 'singer/songwriter', jazz: 'jazz', global: 'latin', score: 'soundtrack' };

/* ---------- one Gaussian process, grown a vote at a time ---------- */
class Expert {
  constructor(mix) { this.mix = mix; this.L = []; this.r = []; this.n = 0; this.score = 0; this.a = null; }
  add(k, kd, y) {
    const n = this.n, l = new Float32Array(n + 1);
    let mu = 0, v = kd + this.mix.noise;
    for (let i = 0; i < n; i++) {
      const Li = this.L[i]; let s = k[i];
      for (let j = 0; j < i; j++) s -= Li[j] * l[j];
      s /= Li[i]; l[i] = s; mu += s * this.r[i]; v -= s * s;
    }
    const sd = Math.sqrt(Math.max(v, 0.02));
    l[n] = sd; this.L.push(l); this.r.push((y - mu) / sd); this.n++; this.a = null;
    return { mu, sd };
  }
  alpha() {
    if (this.a) return this.a;
    const a = Float64Array.from(this.r);
    for (let i = this.n - 1; i >= 0; i--) { const Li = this.L[i], ai = (a[i] /= Li[i]); for (let j = 0; j < i; j++) a[j] -= Li[j] * ai; }
    return (this.a = a);
  }
  spread(k, kd) {
    const n = this.n, l = new Float32Array(n); let v = kd + this.mix.noise;
    for (let i = 0; i < n; i++) { const Li = this.L[i]; let s = k[i]; for (let j = 0; j < i; j++) s -= Li[j] * l[j]; s /= Li[i]; l[i] = s; v -= s * s; }
    return Math.sqrt(Math.max(v, 0.02));
  }
}

/* lenses: 0 map, 1 same artist, 2 genre, 3 sound (seven axes), 4 sound (timbre), 5 era */
const NC = 6;
const MIXES = [];
for (const sound of [[0.15, 0], [1, 0], [0.2, 0.8]]) for (const era of [0.1, 0.6]) for (const noise of [0.25, 0.9]) MIXES.push({ w: [1, 1, 0.25, sound[0], sound[1], era], noise });
const AXIS_SD = [0.2, 0.25, 0.22, 0.25, 0.22, 0.2, 0.2];
const DEFAULT_H = [0.6, 1.5, 0.34, 1.1, 0.8, 0.07, 3];
const KEEP_VOTES = 800;

class Brain {
  constructor(map) { this.map = null; this.reset(); if (map) this.setMap(map); }
  setMap(map) { this.map = map; }
  get h() { return this.map ? this.map.meta.h : DEFAULT_H; }
  reset() {
    this.items = []; this.y = []; this.experts = MIXES.map((m) => new Expert(m));
    this.cal = { a: 1, b: 0, rec: [] }; this.xs = null; this._w = null;
  }
  /* what the model looks at for one song */
  item(t) {
    const it = { id: t.id, title: t.title, artist: t.artist, ak: t.akey || normName(t.artist), genre: (t.genre || '').toLowerCase(), fam: t.family || '', year: t.year > 1900 ? t.year : 0, e: -1, v: null, s: null, x: null, seed: !!t.seed };
    if (this.map) {
      it.e = t.e >= 0 ? t.e : this.map.find(t.artist);
      it.v = it.e >= 0 ? this.map.vec(it.e) : this.map.genres[it.genre] || this.map.genres[FAMILY_GENRE[it.fam]] || null;
    }
    if (t.s && t.s.length === 7) it.s = t.s;
    if (t.x && t.x.length) it.x = t.x;
    return it;
  }
  lenses(a, b, out) {
    const h = this.h, same = a === b;
    let c = 0;
    if (a.v && b.v) { if (same) c = 1; else { const u = a.v, w = b.v; for (let j = 0; j < u.length; j++) c += u[j] * w[j]; } }
    out[0] = a.v && b.v ? h[1] * Math.exp((c - 1) / h[2]) + h[3] * c : same ? h[1] + h[3] : 0;
    out[1] = same || (a.e >= 0 && b.e >= 0 ? a.e === b.e : a.ak === b.ak) ? h[4] : 0;
    out[2] = same ? 1 : (a.genre && a.genre === b.genre ? 0.5 : 0) + (a.fam && a.fam === b.fam ? 0.5 : 0);
    let ks = 0.45; // sound unknown: assume average likeness
    if (same) ks = 1;
    else if (a.s && b.s) { let d = 0; for (let j = 0; j < 7; j++) { const q = (a.s[j] - b.s[j]) / AXIS_SD[j]; d += q * q; } ks = Math.exp(-d / 7 / 0.98); }
    out[3] = ks;
    if (same) out[4] = 1;
    else if (a.x && b.x && this.xs) { let d = 0; const m = Math.min(a.x.length, b.x.length); for (let j = 0; j < m; j++) { const q = (a.x[j] - b.x[j]) / this.xs[j]; d += q * q; } out[4] = Math.exp(-d / m / 1.4); }
    else out[4] = ks;
    out[5] = same ? 1 : a.year && b.year ? Math.exp(-(((a.year - b.year) / 8) ** 2) / 2) : 0.4;
  }
  weights() {
    if (this._w) return this._w;
    const m = Math.max(...this.experts.map((e) => e.score)), w = this.experts.map((e) => Math.exp(e.score - m)), s = w.reduce((a, b) => a + b, 0);
    return (this._w = w.map((x) => x / s));
  }
  /* learn one vote; returns the odds given just before the vote was known */
  vote(t, liked) {
    if (this.y.length >= KEEP_VOTES * 1.25) this.trim();
    const it = this.item(t), n = this.items.length, C = new Float32Array(n * NC), c = new Float64Array(NC), y = liked ? 1 : -1, b0 = this.h[0], sc = this.h[6];
    for (let i = 0; i < n; i++) { this.lenses(it, this.items[i], c); C.set(c, i * NC); }
    this.lenses(it, it, c);
    const W = this.weights(), k = new Float32Array(n); let z = 0;
    const z1 = [];
    this.experts.forEach((ex, q) => {
      const w = ex.mix.w; let kd = b0; for (let j = 0; j < NC; j++) kd += w[j] * c[j];
      for (let i = 0; i < n; i++) { let s = b0; for (let j = 0; j < NC; j++) s += w[j] * C[i * NC + j]; k[i] = s; }
      const { mu, sd } = ex.add(k, kd, y), g = (2 * sc * mu) / sd;
      z1.push(g); z += W[q] * g;
    });
    this.items.push(it); this.y.push(y);
    const p = this.odds(z);
    if (!it.seed) { // artists you named are taken as given, not as guesses to be scored on
      this.experts.forEach((ex, q) => { ex.score = ex.score * 0.99 + Math.log(clamp(sig(y * z1[q] * this.cal.a), 1e-4, 1)); });
      this.cal.rec.push([z, y]); this.calibrate();
    }
    this._w = null;
    return p;
  }
  odds(z) { return clamp(sig(this.cal.a * z + this.cal.b), 0.02, 0.98); }
  calibrate() { // shrink or stretch the odds to match the record so far
    const R = this.cal.rec.slice(-150); let a = this.cal.a, b = this.cal.b;
    for (let it = 0; it < 4; it++) {
      let ga = (0.75 - a) * 25, gb = -b * 8, haa = 25, hbb = 8, hab = 0;
      for (const [z, y] of R) { const p = sig(a * z + b), t = y > 0 ? 1 : 0, w = p * (1 - p); ga += (t - p) * z; gb += t - p; haa += w * z * z; hbb += w; hab += w * z; }
      const det = haa * hbb - hab * hab; a += (hbb * ga - hab * gb) / det; b += (haa * gb - hab * ga) / det;
      a = clamp(a, 0.2, 2.5); b = clamp(b, -1.5, 1.5);
    }
    this.cal.a = a; this.cal.b = b;
  }
  trim() { // very long sessions: named artists stay, the oldest votes go
    const all = this.items.map((t, i) => [Object.assign({}, t, { akey: t.ak, family: t.fam }), this.y[i] > 0]), xs = this.xs;
    const named = all.filter((v) => v[0].seed), rest = all.filter((v) => !v[0].seed).slice(-(KEEP_VOTES - named.length));
    this.reset(); this.xs = xs; for (const [t, liked] of named.concat(rest)) this.vote(t, liked);
  }
  setTimbreScale(rows) { // spread of each timbre number across songs measured so far
    const m = rows.length ? rows[0].length : 0; if (rows.length < 8) { this.xs = null; return; }
    this.xs = Array.from({ length: m }, (_, j) => { let a = 0, b = 0; for (const r of rows) a += r[j]; a /= rows.length; for (const r of rows) b += (r[j] - a) ** 2; return Math.sqrt(b / rows.length) + 1e-3; });
  }
  /* replay a whole history; returns the odds each vote would have been given */
  fit(votes) { this.reset(); this.setTimbreScale(votes.filter((v) => v.x && v.x.length).map((v) => v.x)); return votes.slice(-KEEP_VOTES).map((v) => this.vote(v, v.liked)); }
  /* odds for many songs. detail=true adds spread (how unsure) and the reasons */
  predict(list, detail) {
    const n = this.items.length, W = this.weights(), Q = this.experts.length, b0 = this.h[0], sc = this.h[6];
    if (!n) return list.map(() => ({ z: 0, p: 0.5, sd: 1, why: null }));
    // weight every vote by how much it matters to the current mix of experts
    const A = new Float64Array(n * NC), B = new Float64Array(n), sdq = this.experts.map((ex) => Math.sqrt(ex.mix.noise + 0.9));
    this.experts.forEach((ex, q) => { if (W[q] < 1e-4) return; const al = ex.alpha(), f = (W[q] * 2 * sc) / sdq[q]; for (let i = 0; i < n; i++) { B[i] += f * al[i] * b0; for (let j = 0; j < NC; j++) A[i * NC + j] += f * al[i] * ex.mix.w[j]; } });
    const c = new Float64Array(NC), out = [];
    for (const it of list) {
      let z = 0; const part = detail ? new Float64Array(NC) : null; let best = null, bv = 0;
      for (let i = 0; i < n; i++) {
        this.lenses(it, this.items[i], c); let s = 0;
        for (let j = 0; j < NC; j++) { const u = A[i * NC + j] * c[j]; s += u; if (part) part[j] += u; }
        z += s + B[i];
        if (detail && this.y[i] > 0) { const u = A[i * NC] * c[0] + A[i * NC + 1] * c[1]; if (u > bv && this.items[i].e !== it.e) { bv = u; best = this.items[i]; } }
      }
      const r = { z, p: 0, sd: 1, why: null };
      if (detail) {
        // exact spread, so a song unlike anything rated sits nearer 50%
        let sd = 0, zz = 0; const C = new Float32Array(n * NC); for (let i = 0; i < n; i++) { this.lenses(it, this.items[i], c); C.set(c, i * NC); } this.lenses(it, it, c);
        const k = new Float32Array(n);
        this.experts.forEach((ex, q) => {
          if (W[q] < 0.02) return; const w = ex.mix.w, al = ex.alpha(); let kd = b0, mu = 0; for (let j = 0; j < NC; j++) kd += w[j] * c[j];
          for (let i = 0; i < n; i++) { let s = b0; for (let j = 0; j < NC; j++) s += w[j] * C[i * NC + j]; k[i] = s; mu += s * al[i]; }
          const v = ex.spread(k, kd); sd += W[q] * v; zz += W[q] * ((2 * sc * mu) / v);
        });
        const tot = W.reduce((a, w) => a + (w < 0.02 ? 0 : w), 0); r.z = zz / tot; r.sd = sd / tot;
        r.why = { map: part[0], artist: part[1], genre: part[2], sound: part[3] + part[4], era: part[5], like: best && bv > 0.08 * Math.max(1, Math.abs(z)) ? { artist: best.artist, title: best.title, seed: best.seed } : null };
      }
      r.p = this.odds(r.z); out.push(r);
    }
    return out;
  }
  /* first songs: well known, and as unlike each other as possible, so a few votes say a lot */
  spread(list, chosen, count) {
    const M = this.map, out = [], taken = chosen.filter((t) => t && t.v).map((t) => t.v);
    const pool = list.map((t) => ({ t, base: M && t.e >= 0 ? M.pop[t.e] / 255 : 0.3, near: 0 }));
    const bump = (v) => { for (const q of pool) if (q.t.v) { let d = 0; for (let j = 0; j < v.length; j++) d += v[j] * q.t.v[j]; if (d > q.near) q.near = d; } };
    taken.forEach(bump);
    while (out.length < count) {
      let best = null, bs = -1e9; for (const q of pool) if (!out.includes(q.t)) { const s = q.base - q.near; if (s > bs) { bs = s; best = q.t; } }
      if (!best) break; out.push(best); if (best.v) bump(best.v);
    }
    return out;
  }
  /* which lenses the trusted experts lean on, as shares of the whole */
  leaning() {
    const W = this.weights(), t = { who: 0, sound: 0, era: 0, genre: 0 }, n = this.items.length; if (n < 2) return null;
    const c = new Float64Array(NC), s = new Float64Array(NC);
    // how much each lens moves the odds across the songs voted on
    const A = new Float64Array(n * NC); this.experts.forEach((ex, q) => { const al = ex.alpha(); for (let i = 0; i < n; i++) for (let j = 0; j < NC; j++) A[i * NC + j] += W[q] * al[i] * ex.mix.w[j]; });
    const step = Math.max(1, Math.floor(n / 120)), R = [];
    for (let a = 0; a < n; a += step) { s.fill(0); for (let i = 0; i < n; i++) { if (i === a) continue; this.lenses(this.items[a], this.items[i], c); for (let j = 0; j < NC; j++) s[j] += A[i * NC + j] * c[j]; } R.push(Array.from(s)); }
    const spread = (f) => { const v = R.map(f), m = v.reduce((x, y) => x + y, 0) / v.length; return Math.sqrt(v.reduce((x, y) => x + (y - m) ** 2, 0) / v.length); };
    t.who = spread((r) => r[0] + r[1]); t.genre = spread((r) => r[2]); t.sound = spread((r) => r[3] + r[4]); t.era = spread((r) => r[5]);
    const sum = t.who + t.genre + t.sound + t.era || 1; for (const k in t) t[k] /= sum;
    return t;
  }
  /* the best artists on the whole map that this listener hasn't met, spread out so they aren't all one scene */
  scouts(count, skip, minPop = 60) {
    if (!this.map || !this.items.length) return [];
    const M = this.map, d = M.d, n = this.items.length, W = this.weights(), h = this.h, al = new Float64Array(n);
    this.experts.forEach((ex, q) => { const a = ex.alpha(); for (let i = 0; i < n; i++) al[i] += W[q] * a[i]; });
    // squash the exponential part into a lookup so 46,000 artists x every vote stays quick
    const T = new Float32Array(2049); for (let i = 0; i <= 2048; i++) { const c = i / 1024 - 1; T[i] = h[1] * Math.exp((c - 1) / h[2]) + h[3] * c; }
    const use = []; for (let i = 0; i < n; i++) if (this.items[i].v && Math.abs(al[i]) > 1e-3) use.push(i);
    const met = new Set(this.items.map((t) => t.e)); const top = [];
    for (let a = 0; a < M.n; a++) {
      if (M.pop[a] < minPop || !M.fresh[a] || met.has(a) || (skip && skip.has(a))) continue;
      let s = 0; const o = a * d;
      for (const i of use) { const v = this.items[i].v; let c = 0; for (let j = 0; j < d; j++) c += v[j] * M.X[o + j]; s += al[i] * T[((c + 1) * 1024) | 0]; }
      if (s > 0) top.push([s + M.pop[a] / 1500, a]);
    }
    top.sort((x, y) => y[0] - x[0]);
    const out = [];
    for (const [s, a] of top.slice(0, 400)) {
      if (out.length >= count) break;
      const va = M.vec(a); let ok = true;
      for (const o of out) { const vb = M.vec(o.i); let c = 0; for (let j = 0; j < d; j++) c += va[j] * vb[j]; if (c > 0.8) { ok = false; break; } }
      if (ok) out.push({ i: a, name: M.names[a], score: s });
    }
    return out;
  }
}
const API = { Brain, TasteMap, normName, MIXES };
if (typeof module !== 'undefined' && module.exports) module.exports = API;
root.HooklineBrain = API;

/* ---------- worker front door ---------- */
if (typeof importScripts === 'function' && typeof document === 'undefined') {
  let brain = new Brain(), votes = []; const known = new Map();
  const post = (id, r) => root.postMessage({ id, r });
  const as = (t) => { const k = brain.item(t); known.set(String(t.id), k); return k; };
  const state = () => ({ n: brain.items.length, leaning: brain.leaning(), cal: brain.cal.a });
  root.onmessage = async (e) => {
    const { id, op, a } = e.data;
    try {
      if (op === 'fit') { votes = a.votes; const p = brain.fit(votes); known.clear(); post(id, { p, ...state() }); }
      else if (op === 'map') {
        const map = new TasteMap(a.buf); brain = new Brain(map); known.clear();
        const p = brain.fit(votes); post(id, { p, artists: map.n, ...state() });
      } else if (op === 'vote') { votes.push(Object.assign({}, a.t, { liked: a.liked })); const p = brain.vote(a.t, a.liked); post(id, { p, first: brain.predict(a.first.map(as), true), ...state() }); }
      else if (op === 'score') {
        const its = a.list.map((t) => (t.bare ? known.get(String(t.id)) : as(t))), ok = its.filter(Boolean), r = brain.predict(ok, !!a.detail);
        let i = 0; post(id, its.map((t) => (t ? r[i++] : null)));
      } else if (op === 'spread') post(id, brain.spread(a.ids.map((k) => known.get(String(k))).filter(Boolean), brain.items.concat(a.chosen.map((k) => known.get(String(k)))), a.count).map((t) => t.id));
      else if (op === 'scouts') post(id, brain.scouts(a.count, new Set(a.skip || []), a.minPop));
      else if (op === 'search') post(id, brain.map ? brain.map.search(a.q) : []);
      else if (op === 'find') post(id, brain.map ? a.names.map((n) => brain.map.find(n)) : a.names.map(() => -1));
    } catch (err) { root.postMessage({ id, err: String((err && err.message) || err) }); }
  };
}
})(typeof self !== 'undefined' ? self : globalThis);
