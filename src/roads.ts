import { km, near, pathKm, simplify, type LngLat } from './geo.ts';
import type { Leg } from './timeline.ts';

// The public OSRM demo server: at most one request a second, light use only.
// Point VITE_OSRM_URL at your own server to lift the limits.
const HOST = import.meta.env?.VITE_OSRM_URL || 'https://router.project-osrm.org';
const CAP = 120, PACE = 1100;

const db = () => new Promise<IDBDatabase>((ok, no) => {
  const r = indexedDB.open('yearline', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('roads');
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
});
async function store<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  try { const d = await db(); return await new Promise((ok, no) => { const r = fn(d.transaction('roads', mode).objectStore('roads')); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }); } catch { return undefined; }
}
export const forgetRoads = () => store('readwrite', (s) => s.clear());

type Found = { pts: LngLat[]; km: number };
const cell = (p: LngLat) => `${p[0].toFixed(3)},${p[1].toFixed(3)}`;
const keyOf = (l: Leg) => { const m = l.pts[l.pts.length >> 1]; return `${cell(l.pts[0])}|${m[0].toFixed(2)},${m[1].toFixed(2)}|${cell(l.pts.at(-1)!)}|${Math.round(l.km)}`; };

function thin(p: LngLat[], n: number): LngLat[] {
  let tol = 15, q = p;
  while (q.length > n) { q = simplify(p, tol); tol *= 1.7; }
  return q;
}
async function ask(kind: 'match' | 'route', p: LngLat[], signal?: AbortSignal): Promise<Found | null> {
  const c = p.map((q) => `${near(q[0], 0).toFixed(5)},${q[1].toFixed(5)}`).join(';');
  const extra = kind === 'match' ? `&gaps=ignore&tidy=true&radiuses=${p.map(() => 25).join(';')}` : '&continue_straight=false';
  const r = await fetch(`${HOST}/${kind}/v1/driving/${c}?overview=full&geometries=geojson${extra}`, { signal: signal && AbortSignal.any ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : signal });
  if (r.status === 429) throw new Error('busy');
  const j = await r.json(), found = j.matchings ?? j.routes;
  if (j.code !== 'Ok' || !found?.length) return null;
  const pts = found.flatMap((m: any) => m.geometry.coordinates) as LngLat[];
  return { pts: pts.map((q) => [near(q[0], p[0][0]), q[1]]), km: found.reduce((s: number, m: any) => s + m.distance / 1000, 0) };
}
/** A traced road only counts if it starts and ends where you did and isn't a wild detour. */
export function plausible(l: Leg, f: Found | null): f is Found {
  if (!f || f.pts.length < 2) return false;
  const slack = Math.max(0.4, l.km * 0.04), raw = pathKm(l.pts);
  return km(f.pts[0], l.pts[0]) < slack && km(f.pts.at(-1)!, l.pts.at(-1)!) < slack && f.km > raw * 0.8 && f.km < raw * 1.7 + 0.6;
}

export function roadPlan(legs: Leg[], first: Set<Leg>) {
  const groups = new Map<string, Leg[]>();
  for (const l of legs) if (l.mode === 'road' && l.km > 1 && !l.traced) { const k = keyOf(l); groups.set(k, [...(groups.get(k) ?? []), l]); }
  return [...groups].sort(([, a], [, b]) => +first.has(b[0]) - +first.has(a[0]) || b[0].km * b.length - a[0].km * a.length).slice(0, CAP);
}

export async function traceRoads(plan: [string, Leg[]][], tick: (done: number, total: number) => void, signal: AbortSignal) {
  let traced = 0, last = 0, fails = 0;
  const paced = async (kind: 'match' | 'route', p: LngLat[]) => {
    await new Promise((r) => setTimeout(r, Math.max(0, last + PACE - Date.now()))); last = Date.now();
    if (signal.aborted) return null;
    try { const f = await ask(kind, p, signal); fails = 0; return f; } catch { fails++; return null; }
  };
  for (let i = 0; i < plan.length; i++) {
    if (signal.aborted || fails > 4) break; // server is down or busy: keep the recorded path
    const [key, legs] = plan[i], l = legs[0];
    let f = (await store<Found>('readonly', (s) => s.get(key))) ?? null;
    if (!f) {
      const sparse = l.km / l.pts.length > 3;
      if (!sparse) f = await paced('match', thin(l.pts, 80));
      if (!plausible(l, f)) f = await paced('route', thin(l.pts, 12));
      if (!plausible(l, f) && l.pts.length > 2) f = await paced('route', [l.pts[0], l.pts.at(-1)!]);
      if (plausible(l, f)) { f = { km: f.km, pts: simplify(f.pts, 6) }; const v = f; void store('readwrite', (s) => s.put(v, key)); }
    }
    if (plausible(l, f)) for (const m of legs) {
      const off = near(f.pts[0][0], m.pts[0][0]) - f.pts[0][0];
      m.pts = f.pts.map((p) => [p[0] + off, p[1]]); m.km = f.km; m.traced = true; traced++;
    }
    tick(i + 1, plan.length);
  }
  return { traced, stopped: fails > 4 };
}
