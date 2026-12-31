import { interpolateZoom } from 'd3-interpolate';
import { clamp, km, lerp, mx, my, near, smooth, toLat, toLng, type LngLat } from './geo.ts';
import type { Journey, Step, Year } from './journeys.ts';
import { hasVehicle } from './vehicles.ts';
import type { Leg, Mode } from './timeline.ts';

export interface Cam { x: number; y: number; z: number; tilt: number }
export interface Item { leg: Leg; color: [string, string, string]; t0: number; t1: number; p0: number; p1: number; beat: Beat; cum: number[]; len: number }
export interface Label { at: LngLat; name: string; color: Item['color']; t0: number; t1: number }
export interface Beat { kind: 'open' | 'local' | 'travel' | 'stay' | 'glimpse' | 'end'; t0: number; dur: number; title: string; journey?: Journey; cam: (u: number) => Cam }
export interface Box { w: number; h: number }
export interface Film {
  dur: number; beats: Beat[]; items: Item[]; labels: Label[]; year: Year; yearNo: number;
  cam(t: number): { center: LngLat; zoom: number; pitch: number; bearing: number };
  head(i: Item, t: number): number; kmAt(t: number): number; dateAt(t: number): number; timeOfDate(d: number): number; endAt: number;
}

export const MONTHS = ['#6fb7ff', '#56dcff', '#45eec2', '#7bee6c', '#c9f051', '#ffe34f', '#ffbb3f', '#ff8d48', '#ff6666', '#ff66ab', '#dc7dff', '#9d90ff'];
export const MODES: Record<Mode, { color: string; name: string }> = {
  road: { color: '#ffc83d', name: 'Road' }, rail: { color: '#ff6f91', name: 'Rail' }, air: { color: '#7cd4ff', name: 'Air' },
  foot: { color: '#8df07a', name: 'On foot' }, cycle: { color: '#45eec2', name: 'Cycle' }, water: { color: '#9d90ff', name: 'Water' }, gap: { color: '#ffffff', name: 'Estimated' },
};
const TRIPS = ['#ffbb3f', '#56dcff', '#ff66ab', '#7bee6c', '#dc7dff', '#ff8d48', '#45eec2', '#ffe34f', '#6fb7ff', '#ff6666', '#c9f051', '#9d90ff'];
const MAXZ = 13.4;

type B4 = [number, number, number, number];
const boundsOf = (pts: LngLat[]): B4 => {
  const b: B4 = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [lng, lat] of pts) { const x = mx(lng), y = my(lat); b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); }
  return b;
};
/** Ignore the furthest few percent so one stray errand doesn't shrink the whole city. */
function coreBounds(legs: Leg[], home: LngLat): B4 {
  const pts = legs.flatMap((l) => l.pts.filter((_, i) => i % 4 === 0 || i === l.pts.length - 1));
  if (!pts.length) return boundsOf([home]);
  const xs = pts.map((p) => mx(p[0])).sort((a, b) => a - b), ys = pts.map((p) => my(p[1])).sort((a, b) => a - b), q = (a: number[], f: number) => a[Math.floor((a.length - 1) * f)];
  return [q(xs, 0.03), q(ys, 0.03), q(xs, 0.97), q(ys, 0.97)];
}
const kmToMerc = (d: number, lat: number) => d / (40075 * Math.cos((lat * Math.PI) / 180));

/** speed never quite reaches zero, so lines glide instead of stopping dead */
const ease = (u: number) => u - (0.6 * Math.sin(2 * Math.PI * u)) / (2 * Math.PI);
function unease(p: number) { let a = 0, b = 1; for (let i = 0; i < 24; i++) { const m = (a + b) / 2; ease(m) < p ? (a = m) : (b = m); } return (a + b) / 2; }

const colorOf = (leg: Leg, j?: Journey): Item['color'] => [MONTHS[new Date(leg.start).getUTCMonth()], MODES[leg.mode].color, j ? TRIPS[(j.id - 1) % TRIPS.length] : '#dfeaf2'];
export const nameOf = (j: Journey, homeName: string) => j.title || `${homeName} to ${j.far.name}`;

export function makeFilm(year: Year, yearNo: number, box: Box, target: number): Film {
  const portrait = box.h > box.w;
  const fit = (b: B4, minKm: number, o: { w?: number; h?: number; dx?: number; dy?: number; tilt?: number } = {}): Cam => {
    const cy = (b[1] + b[3]) / 2, m = kmToMerc(minKm, toLat(cy)), W = box.w * (o.w ?? 0.68), H = box.h * (o.h ?? 0.5);
    const z = clamp(Math.min(Math.log2(W / Math.max(b[2] - b[0], m) / 512), Math.log2(H / Math.max(b[3] - b[1], m) / 512)), 0.6, MAXZ), s = 512 * 2 ** z;
    return { x: (b[0] + b[2]) / 2 - ((o.dx ?? 0) * box.w) / s, y: cy - ((o.dy ?? -0.03) * box.h) / s, z, tilt: o.tilt ?? 1 };
  };
  const { home, homeName } = year;
  const homeB = coreBounds(year.local, home), homeCam = fit(homeB, 9);
  const localIn = (u: number): Cam => ({ ...homeCam, z: homeCam.z + 0.22 * u });

  // ── 1. Write the script ─────────────────────────────────────────────
  interface Draft { kind: Beat['kind']; dur: number; title: string; legs: Leg[]; journey?: Journey; step?: Step }
  let style = new Map<Journey, 'full' | 'glimpse' | 'folded'>(year.journeys.map((j) => [j, 'full']));
  const write = (): Draft[] => {
    const out: Draft[] = []; let calm: Leg[] = [];
    const flush = () => {
      if (!calm.length) return;
      const days = (calm.at(-1)!.end - calm[0].start) / 864e5;
      out.push({ kind: 'local', dur: clamp(1.4 + 0.05 * days, 1.6, 5), title: `Around ${homeName}`, legs: calm }); calm = [];
    };
    for (const o of year.order) {
      if (Array.isArray(o)) { calm.push(...o); continue; }
      const s = style.get(o)!;
      if (s === 'folded') { calm.push(...o.legs); continue; }
      flush();
      const title = nameOf(o, homeName);
      if (s === 'glimpse') { out.push({ kind: 'glimpse', dur: 2.6, title, legs: o.legs, journey: o }); continue; }
      for (const step of o.steps) {
        const d = step.legs.reduce((a, l) => a + l.km, 0);
        const dur = step.kind === 'travel' ? 1.7 + 0.75 * Math.log2(1 + d / 30) : 1.5 + Math.min(2, 0.3 * step.legs.length);
        out.push({ kind: step.kind, dur, title, legs: step.legs, journey: o, step });
      }
    }
    flush();
    return out;
  };
  const total = (d: Draft[]) => d.reduce((s, b) => s + b.dur + 0.7, 9);
  const ranked = [...year.journeys].sort((a, b) => a.score - b.score);
  let script = write();
  for (const j of ranked.slice(0, -1)) { if (total(script) <= target * 1.3) break; style.set(j, 'glimpse'); script = write(); }
  for (const j of ranked.slice(0, -3)) { if (total(script) <= target * 1.5) break; style.set(j, 'folded'); script = write(); }
  const pace = Math.min(1, target / total(script));

  // ── 2. Point the camera ─────────────────────────────────────────────
  const beats: Beat[] = [], items: Item[] = [], labels: Label[] = [];
  let t = 0;
  const all = boundsOf([home, ...year.legs.flatMap((l) => l.pts)]);
  const first: Cam = { x: homeCam.x - 0.06, y: lerp(homeCam.y, 0.5, 0.35), z: Math.log2(Math.min(box.w, box.h) / 512) + 1.5, tilt: 0 };
  const push = (b: Omit<Beat, 't0'>) => {
    const prev = beats.at(-1);
    if (prev) { // fly between shots along the smoothest zoom-out-and-in path
      const a = prev.cam(1), c = b.cam(0), w = (q: Cam) => 1 / 2 ** q.z, f = interpolateZoom([a.x, a.y, w(a)], [c.x, c.y, w(c)]), S = f.duration / 1000;
      if (S > 0.15) t += clamp(S * 0.55, 0.35, 2.4) * Math.max(0.7, pace);
      moves.push({ t0: prev.t0 + prev.dur, t1: t, f, a, c });
    }
    const beat = { ...b, t0: t } as Beat; beats.push(beat); t += b.dur; return beat;
  };
  const moves: { t0: number; t1: number; f: (u: number) => [number, number, number]; a: Cam; c: Cam }[] = [];
  const place = (beat: Beat, legs: Leg[], kind: Beat['kind']) => {
    const sum = legs.reduce((s, l) => s + Math.max(l.km, 0.5), 0); let acc = 0;
    legs.forEach((leg, i) => {
      let p0, p1;
      if (kind === 'local' || kind === 'stay') { const d = Math.max(0.09, 1.6 / (legs.length + 1)); p0 = (i / legs.length) * (1 - Math.min(d, 1)); p1 = Math.min(1, p0 + d); }
      else { p0 = acc / sum; acc += Math.max(leg.km, 0.5); p1 = acc / sum; }
      const cum = [0]; for (let k = 1; k < leg.pts.length; k++) cum.push(cum[k - 1] + km(leg.pts[k - 1], leg.pts[k]));
      const flat = kind === 'local' || kind === 'stay', at = (p: number) => beat.t0 + beat.dur * (flat ? p : unease(p));
      items.push({ leg, beat, p0, p1, t0: at(p0), t1: i === legs.length - 1 || p1 >= 1 ? beat.t0 + beat.dur : at(p1), cum, len: cum.at(-1)!, color: colorOf(leg, beat.journey) });
    });
  };

  push({ kind: 'open', dur: 2.6 * Math.max(0.75, pace), title: '', cam: (u) => ({ ...first, x: first.x + 0.03 * u }) });
  for (const d of script) {
    const dur = Math.max(d.dur * pace, d.kind === 'local' ? 1 : 1.2), j = d.journey;
    let cam: Beat['cam'];
    if (d.kind === 'local') {
      const wide = d.legs.some((l) => l.pts.some((p) => km(p, home) > 45)) ? fit(boundsOf(d.legs.flatMap((l) => l.pts)), 9) : null;
      cam = wide ? () => wide : localIn;
    } else if (d.kind === 'glimpse') {
      const c = fit(boundsOf(j!.legs.flatMap((l) => l.pts)), 20); cam = (u) => ({ ...c, z: c.z + 0.12 * u });
    } else if (d.kind === 'stay') {
      const c = fit(boundsOf([d.step!.stop!.at, ...d.legs.flatMap((l) => l.pts)]), 7); cam = (u) => ({ ...c, z: c.z + 0.18 * u });
    } else {
      const pts = d.legs.flatMap((l) => l.pts), cum = [0]; for (let k = 1; k < pts.length; k++) cum.push(cum[k - 1] + km(pts[k - 1], pts[k]));
      const L = cum.at(-1)! || 1, flying = d.legs.some((l) => l.mode === 'air' || l.mode === 'gap'), whole = fit(boundsOf(j!.legs.flatMap((l) => l.pts)), 20);
      const at = (p: number) => along(pts, cum, clamp(p, 0, 1) * L);
      cam = (u) => { // follow the traveller, close at both ends and wider in the open
        const p = ease(u), w = (flying ? 0.12 : 0.07) + (flying ? 0.6 : 0.3) * Math.sin(Math.PI * p), s: LngLat[] = [];
        for (let k = 0; k <= 16; k++) s.push(at(p - w * 0.45 + (w * 1.05 * k) / 16));
        const c = fit(boundsOf(s), clamp(L * 0.03, 4, 60));
        if (!d.step!.homeward) return c;
        const m = smooth(0.08, 0.6, u); // heading home: pull back until the whole journey is in view
        return { x: lerp(c.x, whole.x, m), y: lerp(c.y, whole.y, m), z: lerp(c.z, whole.z, m), tilt: 1 - 0.6 * m };
      };
    }
    const beat = push({ kind: d.kind, dur, title: d.title, journey: j, cam });
    place(beat, d.legs, d.kind);
    if (j) { // stops are named on arrival and stay named until the journey is over
      const color = colorOf(d.legs[0] ?? j.legs[0], j), add = (at: LngLat, name: string, t0: number) => labels.unshift({ at, name, color, t0, t1: Infinity });
      if (!labels.some((l) => l.t1 === Infinity)) add(home, homeName, beat.t0);
      if (d.kind === 'stay') add(d.step!.stop!.at, d.step!.stop!.name, beat.t0 - 0.45);
      if (d.kind === 'glimpse') add(j.far.at, j.far.name, beat.t0 + dur * 0.35);
      if (script[script.indexOf(d) + 1]?.journey !== j) for (const l of labels) if (l.t1 === Infinity) l.t1 = beat.t0 + dur + 0.3;
    }
  }
  const last = portrait ? fit(all, 14, { w: 0.78, h: 0.44, dy: 0, tilt: 0 }) : fit(all, 14, { w: 0.7, h: 0.43, dy: -0.045, tilt: 0 });
  const end = push({ kind: 'end', dur: 6.5, title: '', cam: (u) => ({ ...last, z: last.z + 0.05 * u }) });
  labels.push({ at: home, name: homeName, color: ['#fff', '#fff', '#fff'], t0: end.t0 - 0.6, t1: end.t0 + 1e6 });
  const close = (j: Journey, s: { at: LngLat; name: string }) => labels.push({ at: s.at, name: s.name, color: colorOf(j.legs[0], j), t0: end.t0 - 0.6, t1: end.t0 + 1e6 });
  const byFar = [...year.journeys].sort((a, b) => b.farKm - a.farKm);
  for (const j of byFar) close(j, j.far);
  for (const j of byFar) for (const s of j.steps) if (s.stop && s.stop.leave - s.stop.arrive > 8 * 3600e3) close(j, s.stop); // then overnight stops, where there is room

  for (const l of labels) if (l.t1 === Infinity) l.t1 = end.t0;

  // ── 3. Bake the path, then smooth it with a two-sided filter (no lag) ──
  const HZ = 60, N = Math.ceil(t * HZ) + 1, X = new Float64Array(N), Y = new Float64Array(N), Z = new Float64Array(N), T = new Float64Array(N);
  let bi = 0, mi = 0;
  for (let i = 0; i < N; i++) {
    const s = i / HZ;
    while (bi + 1 < beats.length && s >= beats[bi + 1].t0) bi++;
    while (mi < moves.length && s > moves[mi].t1) mi++;
    const mv = moves[mi], b = beats[bi]; let c: Cam;
    if (mv && s >= mv.t0 && mv.t1 > mv.t0) { const u = (s - mv.t0) / (mv.t1 - mv.t0), e = smooth(0, 1, u), [x, y, w] = mv.f(e); c = { x, y, z: -Math.log2(w), tilt: lerp(mv.a.tilt, mv.c.tilt, e) }; }
    else c = b.cam(clamp((s - b.t0) / b.dur, 0, 1));
    X[i] = c.x; Y[i] = c.y; Z[i] = c.z; T[i] = c.tilt;
  }
  const blur = (a: Float64Array, sigma: number) => {
    const r = Math.ceil(sigma * HZ * 2.5), k = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-(((i - r) / (sigma * HZ)) ** 2) / 2)), out = new Float64Array(N);
    for (let i = 0; i < N; i++) { let s = 0, w = 0; for (let j = -r; j <= r; j++) { const q = clamp(i + j, 0, N - 1); s += a[q] * k[j + r]; w += k[j + r]; } out[i] = s / w; }
    return out;
  };
  const [bx, by, bz, bt] = [blur(X, 0.28), blur(Y, 0.28), blur(Z, 0.28), blur(T, 0.6)];
  const at = (a: Float64Array, s: number) => { const f = clamp(s * HZ, 0, N - 1), i = Math.floor(f); return lerp(a[i], a[Math.min(N - 1, i + 1)], f - i); };

  const byStart = [...items].sort((a, b) => a.t0 - b.t0);
  const film: Film = {
    dur: t, beats, items, labels, year, yearNo, endAt: end.t0,
    cam(s) {
      const z = at(bz, s), tilt = at(bt, s);
      return { center: [toLng(at(bx, s)), toLat(at(by, s))], zoom: z, pitch: 46 * smooth(6.8, 10.6, z) * tilt, bearing: 11 * Math.sin(s * 0.16) * smooth(6, 9.5, z) * tilt };
    },
    head(i, s) {
      if (s >= i.t1) return 1; if (s <= i.t0) return 0;
      const u = (s - i.beat.t0) / i.beat.dur, flat = i.beat.kind === 'local' || i.beat.kind === 'stay';
      return clamp(((flat ? u : ease(u)) - i.p0) / (i.p1 - i.p0), 0, 1);
    },
    kmAt: (s) => items.reduce((d, i) => d + (s <= i.t0 ? 0 : i.leg.km * film.head(i, s)), 0),
    dateAt(s) {
      let d = Date.UTC(yearNo, 0, 1);
      for (const i of byStart) { if (i.t0 > s) break; d = Math.max(d, lerp(i.leg.start, i.leg.end, film.head(i, s))); }
      return d;
    },
    timeOfDate(d) { const i = byStart.find((q) => q.leg.end >= d); return i ? Math.max(0, i.t0 - 0.2) : end.t0; },
  };
  return film;
}

export function along(pts: LngLat[], cum: number[], d: number): LngLat {
  let a = 0, b = cum.length - 1; if (b < 0) return pts[0];
  while (b - a > 1) { const m = (a + b) >> 1; cum[m] <= d ? (a = m) : (b = m); }
  const s = cum[b] - cum[a], f = s ? clamp((d - cum[a]) / s, 0, 1) : 0;
  return [lerp(pts[a][0], near(pts[b][0], pts[a][0]), f), lerp(pts[a][1], pts[b][1], f)];
}
export function headLine(i: Item, f: number): LngLat[] {
  const d = f * i.len; let n = 0, b = i.cum.length;
  while (n < b) { const m = (n + b) >> 1; i.cum[m] < d ? (n = m + 1) : (b = m); }
  return [...i.leg.pts.slice(0, Math.max(1, n)), along(i.leg.pts, i.cum, d)];
}

/** Everyday city loops stay as dots; journeys, and any flight, get their vehicle. */
export const showsVehicle = (i: Item) => hasVehicle(i.leg.ride) && (i.beat.kind !== 'local' || i.leg.ride === 'plane');

export interface Totals { first: number; last: number; flights: number; km: number; journeys: number; farName: string; farKm: number; places: number; days: number; modes: { mode: Mode; km: number }[]; bestDay: { date: number; km: number } }
export function totals(y: Year): Totals {
  const modes = new Map<Mode, number>(), days = new Map<number, number>();
  for (const l of y.legs) { modes.set(l.mode, (modes.get(l.mode) ?? 0) + l.km); const d = Math.floor(l.start / 864e5); days.set(d, (days.get(d) ?? 0) + l.km); }
  const far = [...y.journeys].sort((a, b) => b.farKm - a.farKm)[0], best = [...days].sort((a, b) => b[1] - a[1])[0] ?? [0, 0];
  const names = new Set(y.journeys.flatMap((j) => [j.far.name, ...j.steps.flatMap((s) => (s.stop ? [s.stop.name] : []))]));
  return { first: y.legs[0]?.start ?? 0, last: y.legs.at(-1)?.start ?? 0, flights: y.legs.filter((l) => l.mode === 'air').length, km: [...modes.values()].reduce((a, b) => a + b, 0), journeys: y.journeys.length, farName: far?.edge.name ?? y.homeName, farKm: far?.farKm ?? 0, places: names.size, days: days.size, modes: [...modes].map(([mode, d]) => ({ mode, km: d })).sort((a, b) => b.km - a.km), bestDay: { date: best[0] * 864e5, km: best[1] } };
}
