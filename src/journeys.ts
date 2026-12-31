import { km, type LngLat } from './geo.ts';
import type { Leg, Timeline } from './timeline.ts';

export interface Stop { at: LngLat; name: string; km: number; arrive: number; leave: number }
export interface Step { kind: 'travel' | 'stay'; legs: Leg[]; stop?: Stop; homeward?: boolean }
export interface Journey { id: number; title?: string; legs: Leg[]; steps: Step[]; /** where you went: the place you stayed */ far: Stop; /** the most distant stop */ edge: Stop; farKm: number; km: number; start: number; end: number; score: number }
export interface Year { home: LngLat; homeName: string; journeys: Journey[]; local: Leg[]; order: (Journey | Leg[])[] ; legs: Leg[] }

const NEAR_HOME = 15, AWAY = 35;

/** Home is wherever the most night hours were spent, with a nudge for places Google labelled as home. */
export function findHome(tl: Timeline): LngLat {
  const cells = new Map<string, { w: number; x: number; y: number; n: number }>();
  const add = (p: LngLat, w: number) => {
    const k = `${Math.round(p[0] * 300)},${Math.round(p[1] * 300)}`, c = cells.get(k) ?? { w: 0, x: 0, y: 0, n: 0 };
    c.w += w; c.x += p[0]; c.y += p[1]; c.n++; cells.set(k, c);
  };
  for (const v of tl.visits) {
    let night = 0;
    for (let t = v.start; t < v.end; t += 3600e3) { const h = new Date(t).getUTCHours(); if (h >= 22 || h < 6) night++; }
    add(v.at, (night + 0.1) * (v.home ? 1.5 : 1));
  }
  if (!cells.size) tl.legs.forEach((l, i) => add(l.pts[0], Math.max(0.1, i ? Math.min(14, (l.u0 - tl.legs[i - 1].u1) / 3600e3) : 1)));
  const best = [...cells.values()].sort((a, b) => b.w - a.w)[0];
  return best ? [best.x / best.n, best.y / best.n] : [0, 0];
}

export function findJourneys(tl: Timeline): Year {
  const home = findHome(tl), legs = tl.legs, far = (l: Leg) => Math.max(...l.pts.map((p) => km(p, home)));
  if (legs.length) home[0] += Math.round((legs[0].pts[0][0] - home[0]) / 360) * 360;
  const order: Year['order'] = [], journeys: Journey[] = [], local: Leg[] = [];
  let calm: Leg[] = [], trip: Leg[] | null = null;
  const closeTrip = () => { if (trip?.length) { const j = makeJourney(trip, home, journeys.length + 1); if (calm.length) order.push(calm); calm = []; journeys.push(j); order.push(j); } trip = null; };
  for (const l of legs) {
    if (!trip && far(l) > AWAY) {
      trip = [];
      // take back the short hops made since last leaving the home area
      while (calm.length && km(calm.at(-1)!.pts[0], home) > NEAR_HOME) trip.unshift(calm.pop()!);
    }
    (trip ?? calm).push(l);
    if (trip && km(l.pts.at(-1)!, home) < NEAR_HOME) closeTrip();
  }
  closeTrip();
  if (calm.length) order.push(calm);
  // Somewhere you go again and again for the day is a commute, not a journey
  const commute = new Set(journeys.filter((j) => { const day = (q: Journey) => q.end - q.start < 864e5 && km(q.far.at, j.far.at) < 15; return day(j) && journeys.filter(day).length >= 10; }));
  if (commute.size) {
    const flat = order.splice(0).map((o) => (!Array.isArray(o) && commute.has(o) ? o.legs : o));
    for (const o of flat) { const last = order.at(-1); if (Array.isArray(o) && Array.isArray(last)) last.push(...o); else order.push(Array.isArray(o) ? [...o] : o); }
    const keep = journeys.filter((j) => !commute.has(j)); journeys.splice(0, Infinity, ...keep); keep.forEach((j, i) => (j.id = i + 1));
  }
  for (const o of order) if (Array.isArray(o)) local.push(...o);
  journeys.forEach((j, i) => {
    const seen = journeys.slice(0, i).some((q) => km(q.far.at, j.far.at) < 25);
    j.score = Math.log2(1 + j.farKm) * (seen ? 0.45 : 1) + Math.min(2, (j.end - j.start) / (3 * 864e5));
  });
  return { home, homeName: 'Home', journeys, local, order, legs };
}

function makeJourney(legs: Leg[], home: LngLat, id: number): Journey {
  let farKm = 0;
  for (const l of legs) for (const p of l.pts) farKm = Math.max(farKm, km(p, home));
  const cut = Math.max(25, Math.min(120, farKm * 0.15));
  const steps: Step[] = []; let run = 0; const stops: { s: Stop; d: number }[] = [];
  const isLong = (l: Leg) => l.mode === 'gap' || l.mode === 'air' || l.km >= cut;
  legs.forEach((l, i) => {
    const last = steps.at(-1), next = legs[i + 1], endAt = l.pts.at(-1)!;
    run += l.km;
    if (isLong(l)) {
      if (last?.kind === 'travel') last.legs.push(l); else steps.push({ kind: 'travel', legs: [l] });
      const stop: Stop = { at: endAt, name: '', km: run, arrive: l.u1, leave: next?.u0 ?? l.u1 };
      const d = km(endAt, home);
      if (d > NEAR_HOME) stops.push({ s: stop, d });
      if (next && d > NEAR_HOME && (!isLong(next) || next.u0 - l.u1 > 90 * 60e3)) steps.push({ kind: 'stay', legs: [], stop });
    } else if (last?.kind === 'stay') { last.legs.push(l); last.stop!.leave = next?.u0 ?? l.u1; }
    else if (last) last.legs.push(l);
    else steps.push({ kind: 'travel', legs: [l] });
  });
  const end = steps.at(-1)!;
  if (end.kind === 'travel' && km(end.legs.at(-1)!.pts.at(-1)!, home) < NEAR_HOME) end.homeward = true;
  // A layover isn't a destination: distance counts in full only after about half a day there
  const best = (score: (q: { s: Stop; d: number }) => number) => stops.reduce<{ s: Stop; d: number } | undefined>((a, b) => (!a || score(b) > score(a) ? b : a), undefined)?.s;
  let far = best(({ s, d }) => d * (0.15 + 0.85 * Math.min(1, (s.leave - s.arrive) / (10 * 3600e3)))), edge = best(({ d }) => d);
  if (!far) { // a round trip in one go: its turning point is the destination
    let at = home, most = 0, when = legs[0].u0;
    for (const l of legs) for (const p of l.pts) if (km(p, home) > most) { most = km(p, home); at = p; when = l.u1; }
    far = { at, name: '', km: run / 2, arrive: when, leave: when };
  }
  return { id, legs, steps, far, edge: edge ?? far, farKm, km: run, start: legs[0].start, end: legs.at(-1)!.end, score: 0 };
}
