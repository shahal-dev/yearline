import { greatCircle, km, near, pathKm, simplify, type LngLat } from './geo.ts';

export type Mode = 'road' | 'rail' | 'air' | 'foot' | 'cycle' | 'water' | 'gap';
export type Ride = 'plane' | 'train' | 'bus' | 'car' | 'motorcycle' | 'bike' | 'boat' | 'walk' | 'none';
export interface Leg {
  id: number; start: number; end: number; // local wall-clock ms, read with UTC getters
  mode: Mode; ride: Ride; pts: LngLat[]; km: number; traced?: boolean;
}
export interface Visit { start: number; end: number; at: LngLat; home: boolean }
export interface Timeline { legs: Leg[]; visits: Visit[] }

interface Fix { t: number; p: LngLat }
interface Act { t0: number; t1: number; type: string; from?: LngLat; to?: LngLat; km?: number; pts?: LngLat[] }
interface Raw { acts: Act[]; visits: Visit[]; fixes: Fix[] }

/** Timestamps become local wall-clock time, so "14 March" means 14 March where you were. */
export function wall(s: string | undefined): number {
  if (!s) return NaN;
  const utc = Date.parse(s), m = /([+-])(\d\d):?(\d\d)$/.exec(s);
  if (m && s.includes('T')) return utc + (m[1] === '-' ? -1 : 1) * (+m[2] * 60 + +m[3]) * 60e3;
  return utc - new Date(utc).getTimezoneOffset() * 60e3;
}
/** Reads "23.7°, 90.4°", "geo:23.7,90.4" and { latLng }. */
export function point(v: any): LngLat | undefined {
  if (v && typeof v === 'object') {
    if ('latitudeE7' in v) return e7(v.latitudeE7, v.longitudeE7);
    if ('latE7' in v) return e7(v.latE7, v.lngE7);
    v = v.latLng ?? v.point;
  }
  if (typeof v !== 'string') return;
  const m = v.match(/-?\d+(?:\.\d+)?/g);
  if (!m || m.length < 2) return;
  const lat = +m[0], lng = +m[1];
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && (lat || lng) ? [lng, lat] : undefined;
}
function e7(lat: any, lng: any): LngLat | undefined {
  if (lat == null || lng == null) return;
  // Takeout sometimes stores negative values as unsigned 32-bit
  const f = (n: number, lim: number) => (n > lim * 1e7 ? n - 2 ** 32 : n) / 1e7;
  return [f(+lng, 180), f(+lat, 90)];
}
/** The vehicle to draw. Google's guess is used where it gives one; an unlabelled drive is a car. */
export function rideOf(type: string, mode: Mode): Ride {
  const t = type.toUpperCase();
  if (mode === 'road') return /BUS/.test(t) ? 'bus' : /MOTORCYC/.test(t) ? 'motorcycle' : 'car';
  return ({ air: 'plane', rail: 'train', foot: 'walk', cycle: 'bike', water: 'boat', gap: 'none' } as const)[mode];
}
function modeOf(type: string, dist: number, ms: number): Mode {
  const t = type.toUpperCase().replace(/[^A-Z]/g, '_');
  const kmh = dist / Math.max(ms / 3600e3, 1 / 60);
  if (/FLY/.test(t) || (dist > 250 && kmh > 280)) return 'air';
  if (/TRAIN|SUBWAY|TRAM|RAIL/.test(t)) return 'rail';
  if (/WALK|RUN|HIK|FOOT/.test(t) && kmh < 25) return 'foot';
  if (/CYCL/.test(t) && !/MOTOR/.test(t)) return 'cycle';
  if (/BOAT|FERRY|SAIL|KAYAK|ROW/.test(t)) return 'water';
  return 'road';
}

function readSegments(list: any[], out: Raw) {
  for (const s of list) {
    const t0 = wall(s.startTime), t1 = wall(s.endTime);
    if (s.visit) {
      const c = s.visit.topCandidate ?? {}, at = point(c.placeLocation);
      if (at && t1 > t0) out.visits.push({ start: t0, end: t1, at, home: /home/i.test(c.semanticType ?? '') });
    }
    if (s.activity) {
      const a = s.activity;
      if (t1 > t0) out.acts.push({ t0, t1, type: a.topCandidate?.type ?? '', from: point(a.start), to: point(a.end), km: +a.distanceMeters / 1000 || undefined });
    }
    for (const q of s.timelinePath ?? []) {
      const p = point(q.point), t = q.time ? wall(q.time) : t0 + (+q.durationMinutesOffsetFromStartTime || 0) * 60e3;
      if (p && t) out.fixes.push({ t, p });
    }
  }
}
function readTakeout(list: any[], out: Raw) {
  for (const o of list) {
    const s = o.activitySegment, v = o.placeVisit, d = (s ?? v)?.duration;
    if (!d) continue;
    const t0 = wall(d.startTimestamp ?? iso(d.startTimestampMs)), t1 = wall(d.endTimestamp ?? iso(d.endTimestampMs));
    if (!(t1 > t0)) continue;
    if (v) { const at = point(v.location); if (at) out.visits.push({ start: t0, end: t1, at, home: /HOME/.test(v.location.semanticType ?? '') }); }
    if (s) {
      const mid = s.simplifiedRawPath?.points ?? s.waypointPath?.waypoints ?? [];
      out.acts.push({ t0, t1, type: s.activityType ?? '', from: point(s.startLocation), to: point(s.endLocation), km: s.distance / 1000 || undefined, pts: mid.map(point).filter(Boolean) });
    }
  }
}
const iso = (ms: any) => (ms ? new Date(+ms).toISOString() : undefined);

export function readFile(json: any, out: Raw) {
  if (Array.isArray(json)) readSegments(json, out);
  else if (json?.semanticSegments) readSegments(json.semanticSegments, out);
  else if (json?.timelineObjects) readTakeout(json.timelineObjects, out);
  else if (json?.locations) for (const l of json.locations) {
    const p = point(l), t = wall(l.timestamp ?? iso(l.timestampMs));
    if (p && t && !(l.accuracy > 200)) out.fixes.push({ t, p });
  } else throw new Error('not-timeline');
}
export const emptyRaw = (): Raw => ({ acts: [], visits: [], fixes: [] });

/** Fixes no real vehicle could reach are GPS or cell-tower errors. */
function clean(f: Fix[], maxKmh: number): Fix[] {
  const out: Fix[] = [];
  for (let i = 0; i < f.length; i++) {
    const a = out.at(-1), b = f[i], c = f[i + 1];
    if (a && c) {
      const v = (p: Fix, q: Fix) => km(p.p, q.p) / Math.max((q.t - p.t) / 3600e3, 1 / 120);
      if (km(a.p, b.p) > 0.5 && v(a, b) > maxKmh && km(a.p, c.p) < km(a.p, b.p)) continue;
      if (km(a.p, b.p) + km(b.p, c.p) > 6 * km(a.p, c.p) + 4 && v(a, b) > 90 && v(b, c) > 90) continue;
    }
    out.push(b);
  }
  return out;
}

export function build(raw: Raw): Timeline {
  const { acts, visits, fixes } = raw;
  fixes.sort((a, b) => a.t - b.t); visits.sort((a, b) => a.start - b.start); acts.sort((a, b) => a.t0 - b.t0);
  const lower = (t: number) => { let a = 0, b = fixes.length; while (a < b) { const m = (a + b) >> 1; fixes[m].t < t ? (a = m + 1) : (b = m); } return a; };
  const legs: Leg[] = [];
  const add = (t0: number, t1: number, type: string, f: Fix[], given?: number) => {
    if (f.length < 2) return;
    const direct = km(f[0].p, f.at(-1)!.p), mode = modeOf(type, Math.max(direct, given && given < direct * 3 ? given : 0), t1 - t0);
    let pts = mode === 'air' ? greatCircle(f[0].p, f.at(-1)!.p) : clean(f, mode === 'rail' ? 350 : 220).map((q) => q.p);
    pts = pts.filter((p, i) => !i || p[0] !== pts[i - 1][0] || p[1] !== pts[i - 1][1]);
    const len = pathKm(pts);
    if (pts.length < 2 || len < 0.15) return;
    // Google's own distance follows the road between sparse fixes, so prefer it when it is plausible
    const dist = given && given > len * 0.9 && given < len * 1.9 ? given : len;
    legs.push({ id: 0, start: t0, end: t1, mode, ride: rideOf(type, mode), pts: simplify(pts, 8), km: dist });
  };
  let covered = -Infinity;
  for (const a of acts) {
    if (a.t1 <= covered) continue; // overlapping duplicates from merged exports
    covered = a.t1;
    const inner = a.pts?.length ? a.pts.map((p, i) => ({ p, t: a.t0 + ((a.t1 - a.t0) * (i + 1)) / (a.pts!.length + 1) })) : fixes.slice(lower(a.t0), lower(a.t1 + 1));
    const f = [...inner];
    if (a.from) f.unshift({ t: a.t0, p: a.from });
    if (a.to) f.push({ t: a.t1, p: a.to });
    add(a.t0, a.t1, a.type, f, a.km);
  }
  // Movement Google recorded but never labelled as an activity
  const busy = [...acts.map((a) => [a.t0, a.t1]), ...visits.map((v) => [v.start, v.end])].sort((a, b) => a[0] - b[0]);
  let bi = 0, reach = -Infinity, run: Fix[] = [];
  const flush = () => {
    for (const part of splitStops(run)) add(part[0].t, part.at(-1)!.t, '', part);
    run = [];
  };
  for (const f of fixes) {
    while (bi < busy.length && busy[bi][0] <= f.t) reach = Math.max(reach, busy[bi++][1]);
    if (f.t <= reach) { flush(); continue; }
    if (run.length && f.t - run.at(-1)!.t > 45 * 60e3) flush();
    run.push(f);
  }
  flush();
  legs.sort((a, b) => a.start - b.start);
  return { legs, visits };
}

/** Cut a raw GPS stream wherever it stays within 200 m for 10 minutes. */
function splitStops(f: Fix[]): Fix[][] {
  const out: Fix[][] = []; let cur: Fix[] = [], i = 0;
  while (i < f.length) {
    let j = i;
    while (j + 1 < f.length && km(f[i].p, f[j + 1].p) < 0.2) j++;
    cur.push(f[i]);
    if (f[j].t - f[i].t > 10 * 60e3) { out.push(cur); cur = [f[j]]; i = j + 1; } else i++;
  }
  out.push(cur);
  return out.filter((c) => c.length > 1 && c.some((q) => km(q.p, c[0].p) > 0.4));
}

export const yearOf = (t: number) => new Date(t).getUTCFullYear();
export function years(tl: Timeline): { year: number; km: number }[] {
  const m = new Map<number, number>();
  for (const l of tl.legs) m.set(yearOf(l.start), (m.get(yearOf(l.start)) ?? 0) + l.km);
  return [...m].map(([year, d]) => ({ year, km: d })).filter((y) => y.km > 1).sort((a, b) => b.year - a.year);
}

/** One year, joined into a single continuous line: holes in the recording become 'gap' legs. */
export function pickYear(tl: Timeline, year: number): Timeline {
  const visits = tl.visits.filter((v) => yearOf(v.end) >= year && yearOf(v.start) <= year);
  const src = tl.legs.filter((l) => yearOf(l.start) === year), legs: Leg[] = [];
  for (const l of src) {
    const prev = legs.at(-1), end = prev?.pts.at(-1);
    let ref = end?.[0] ?? l.pts[0][0];
    const pts = l.pts.map(([x, y]) => [(ref = near(x, ref)), y] as LngLat);
    if (prev && end && km(end, pts[0]) > 3) {
      const d = km(end, pts[0]);
      legs.push({ id: 0, start: prev.end, end: Math.max(prev.end, l.start), mode: 'gap', ride: 'none', pts: d > 300 ? greatCircle(end, pts[0]) : [end, pts[0]], km: 0 });
    }
    legs.push({ ...l, pts });
  }
  legs.forEach((l, i) => (l.id = i + 1));
  return { legs, visits };
}
