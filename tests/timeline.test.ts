import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { makeFilm } from '../src/film.ts';
import { km } from '../src/geo.ts';
import { findJourneys } from '../src/journeys.ts';
import { build, emptyRaw, pickYear, point, readFile, rideOf, years } from '../src/timeline.ts';

const android = JSON.parse(readFileSync('public/sample-year.json', 'utf8'));
const load = (j: any) => { const r = emptyRaw(); readFile(j, r); return build(r); };
const sum = (t: any) => t.legs.reduce((s: number, l: any) => s + l.km, 0);
const geo = (s: string) => 'geo:' + s.replace(/°/g, '').replace(' ', '');
const e7 = (s: string) => { const [a, b] = s.replace(/°/g, '').split(',').map(Number); return { latitudeE7: Math.round(a * 1e7), longitudeE7: Math.round(b * 1e7) }; };

test('reads every coordinate style', () => {
  assert.deepEqual(point('23.5°, 90.25°'), [90.25, 23.5]);
  assert.deepEqual(point('geo:-33.8,151.2'), [151.2, -33.8]);
  assert.deepEqual(point({ latLng: '23.5°, 90.25°' }), [90.25, 23.5]);
  assert.equal(Math.round(point({ latitudeE7: 407000000, longitudeE7: 4294967296 - 740000000 })![0]), -74);
  assert.equal(point(undefined), undefined);
});
test('keeps local dates, wherever the viewer is', () => {
  const t = load([{ startTime: '2026-01-01T01:00:00.000+06:00', endTime: '2026-01-01T02:00:00.000+06:00', activity: { start: 'geo:23.79,90.40', end: 'geo:23.90,90.40', distanceMeters: '14000', topCandidate: { type: 'in bus' } } }]);
  assert.equal(new Date(t.legs[0].start).toISOString().slice(0, 13), '2026-01-01T01');
});
test('android export', () => {
  const t = load(android), y = findJourneys(pickYear(t, 2026));
  assert.equal(years(t)[0].year, 2026); assert.equal(y.journeys.length, 8);
  assert.ok(km(y.home, [90.4074, 23.7925]) < 0.5);
  const real = android.semanticSegments.reduce((s: number, q: any) => s + (q.activity?.distanceMeters ?? 0) / 1000, 0);
  assert.ok(Math.abs(sum(y) - real) / real < 0.01, `${sum(y)} vs ${real}`);
});
test('iphone export matches android', () => {
  const ios = android.semanticSegments.map((s: any) => {
    const o: any = { startTime: s.startTime, endTime: s.endTime };
    if (s.visit) o.visit = { probability: '0.9', topCandidate: { semanticType: s.visit.topCandidate.semanticType, placeLocation: geo(s.visit.topCandidate.placeLocation.latLng) } };
    if (s.activity) o.activity = { start: geo(s.activity.start.latLng), end: geo(s.activity.end.latLng), distanceMeters: String(s.activity.distanceMeters), topCandidate: { type: s.activity.topCandidate.type.toLowerCase().replace(/_/g, ' ') } };
    if (s.timelinePath) o.timelinePath = s.timelinePath.map((p: any) => ({ point: geo(p.point), durationMinutesOffsetFromStartTime: String(Math.round((Date.parse(p.time) - Date.parse(s.startTime)) / 60e3)) }));
    return o;
  });
  const a = pickYear(load(android), 2026), b = pickYear(load(ios), 2026);
  assert.ok(Math.abs(sum(a) - sum(b)) / sum(a) < 0.02, `${sum(a)} vs ${sum(b)}`); assert.equal(findJourneys(b).journeys.length, 8);
});
test('raw Records.json finds the same journeys', () => {
  const locations = android.semanticSegments.flatMap((s: any) => (s.timelinePath ?? []).map((p: any) => ({ ...e7(p.point), timestamp: p.time, accuracy: 20 })));
  const y = findJourneys(pickYear(load({ locations }), 2026)); assert.ok(y.journeys.length >= 7 && y.journeys.length <= 9, String(y.journeys.length));
});
test('old Takeout format', () => {
  const j = { timelineObjects: [{ placeVisit: { location: e7('23.79, 90.40'), duration: { startTimestamp: '2023-01-01T00:00:00Z', endTimestamp: '2023-01-01T08:00:00Z' } } }, { activitySegment: { startLocation: e7('23.79, 90.40'), endLocation: e7('22.35, 91.82'), distance: 250000, activityType: 'IN_BUS', duration: { startTimestamp: '2023-01-01T08:00:00Z', endTimestamp: '2023-01-01T14:00:00Z' } } }] };
  const y = findJourneys(pickYear(load(j), 2023)); assert.equal(y.journeys.length, 1); assert.equal(Math.round(y.journeys[0].km), 250);
});
test('GPS spikes are dropped and holes count as a straight line', () => {
  const at = (h: number) => new Date(Date.UTC(2026, 4, 1, 0, h * 60)).toISOString().replace('Z', '+00:00');
  const seg = (a: number, b: number, p: string[]) => [{ startTime: at(a), endTime: at(b), timelinePath: p.map((q, i) => ({ point: q, time: at(a + ((b - a) * (i + 1)) / (p.length + 1)) })) }, { startTime: at(a), endTime: at(b), activity: { start: { latLng: p[0] }, end: { latLng: p.at(-1) }, distanceMeters: 3000, topCandidate: { type: 'IN_PASSENGER_VEHICLE' } } }];
  const t = pickYear(load({ semanticSegments: [...seg(8, 8.5, ['23.79°, 90.40°', '23.80°, 90.41°', '25.90°, 92.10°', '23.81°, 90.42°']), ...seg(20, 20.5, ['24.50°, 90.40°', '24.51°, 90.41°', '24.52°, 90.42°'])] }), 2026);
  assert.ok(t.legs[0].pts.every((p) => p[1] < 24)); assert.equal(t.legs[1].mode, 'gap'); assert.ok(t.legs[1].km > 70 && t.legs[1].km < 82); assert.ok(sum(t) < 92);
});
test('rejects other JSON', () => assert.throws(() => load({ hello: 1 }), /not-timeline/));
test('picks the vehicle from Google’s label', () => {
  assert.equal(rideOf('IN_BUS', 'road'), 'bus'); assert.equal(rideOf('in passenger vehicle', 'road'), 'car'); assert.equal(rideOf('MOTORCYCLING', 'road'), 'motorcycle');
  const rides = new Set(load(android).legs.map((l) => l.ride)); for (const r of ['plane', 'train', 'bus', 'car'] as const) assert.ok(rides.has(r), r);
});
test('places are only named once you have been there, and custom journey names are used', () => {
  const y = findJourneys(pickYear(load(android), 2026)); y.homeName = 'Home'; y.journeys.forEach((j) => { j.far.name = `far${j.id}`; j.steps.forEach((s, i) => s.stop && s.stop !== j.far && (s.stop.name = `stop${j.id}-${i}`)); }); y.journeys[2].title = 'Himalaya Expedition';
  const f = makeFilm(y, 2026, { w: 540, h: 960 }, 120);
  assert.ok(f.beats.some((b) => b.title === 'Himalaya Expedition'));
  for (const l of f.labels) {
    assert.ok(Number.isFinite(l.t0) && Number.isFinite(l.t1), l.name);
    const j = y.journeys.find((q) => l.name === `far${q.id}`), beats = f.beats.filter((b) => b.journey === j);
    if (j && l.t0 < f.endAt - 1) assert.ok(l.t0 >= beats[0].t0 - 0.5 && l.t1 <= beats.at(-1)!.t0 + beats.at(-1)!.dur + 0.5, l.name);
  }
});
test('iphone paths in UTC match local activities, and an unlabelled flight across the date line counts', () => {
  const act = (a: string, b: string, p: string, q: string, m: number, type: string) => ({ startTime: a, endTime: b, activity: { start: 'geo:' + p, end: 'geo:' + q, distanceMeters: String(m), topCandidate: { type } } });
  const t = pickYear(load([
    act('2026-12-19T16:00:00.000-07:00', '2026-12-19T20:00:00.000-08:00', '33.43,-112.01', '47.45,-122.31', 1781000, 'flying'),
    act('2026-12-20T09:00:00.000-08:00', '2026-12-20T10:00:00.000-08:00', '47.45,-122.31', '47.60,-122.33', 22000, 'in passenger vehicle'),
    { startTime: '2026-12-20T16:00:00.000Z', endTime: '2026-12-20T18:00:00.000Z', timelinePath: [{ point: 'geo:47.50,-122.20', durationMinutesOffsetFromStartTime: '80' }] },
    act('2026-12-22T19:00:00.000+08:00', '2026-12-22T19:30:00.000+08:00', '1.36,103.99', '1.30,103.85', 18000, 'in bus'),
    act('2026-12-23T20:00:00.000+08:00', '2026-12-23T19:50:00.000+06:00', '1.36,103.99', '23.84,90.40', 2897000, 'flying'),
  ]), 2026);
  assert.equal(t.legs.filter((l) => l.mode === 'air').length, 3); // the last one lands "before" it took off by the clock
  assert.ok(t.legs[1].pts.some((p) => Math.abs(p[0] + 122.2) < 0.01), 'path point joined its drive');
  assert.ok(sum(t) > 17000 && sum(t) < 18500, String(sum(t)));
  const lng = t.legs.flatMap((l) => l.pts.map((p) => p[0])); for (let i = 1; i < lng.length; i++) assert.ok(Math.abs(lng[i] - lng[i - 1]) < 60);
});
test('a layover is not the destination', () => {
  const act = (a: string, b: string, p: string, q: string, type = 'flying') => ({ startTime: a, endTime: b, activity: { start: 'geo:' + p, end: 'geo:' + q, distanceMeters: '1000', topCandidate: { type } } });
  const stay = (a: string, b: string, p: string) => ({ startTime: a, endTime: b, visit: { topCandidate: { semanticType: 'Unknown', placeLocation: 'geo:' + p } } });
  const H = '32.22,-110.97', X = '1.36,103.99', D = '23.84,90.40';
  const y = findJourneys(pickYear(load([stay('2026-10-01T00:00:00Z', '2026-12-20T00:00:00Z', H), act('2026-12-20T00:00:00Z', '2026-12-20T17:00:00Z', H, X), stay('2026-12-20T17:00:00Z', '2026-12-20T20:00:00Z', X), act('2026-12-20T20:00:00Z', '2026-12-21T00:00:00Z', X, D), stay('2026-12-21T00:00:00Z', '2026-12-28T00:00:00Z', D), act('2026-12-28T00:00:00Z', '2026-12-28T02:00:00Z', D, '23.70,90.42', 'in bus')]), 2026));
  assert.equal(y.journeys.length, 1); assert.ok(km(y.journeys[0].far.at, [90.4, 23.84]) < 60); assert.ok(km(y.journeys[0].edge.at, [103.99, 1.36]) < 5);
});
test('damaged entries are skipped, not fatal', () => {
  const good = { startTime: '2026-05-01T08:00:00+06:00', endTime: '2026-05-01T09:00:00+06:00', activity: { start: 'geo:23.79,90.40', end: 'geo:23.90,90.50', distanceMeters: '16000', topCandidate: { type: 'in bus' } } };
  const t = load([null, {}, { ...good, activity: { start: null, end: null, topCandidate: null } }, { ...good, visit: { topCandidate: null }, activity: undefined }, { ...good, activity: undefined, timelinePath: [null, {}, { point: 'x' }] }, good]);
  assert.equal(t.legs.length, 1);
});
test('a regular commute is everyday travel, not hundreds of journeys', () => {
  const act = (d: number, h: number, p: string, q: string) => { const T = Date.UTC(2026, 0, 5 + d, h); return { startTime: new Date(T).toISOString(), endTime: new Date(T + 36e5).toISOString(), activity: { start: 'geo:' + p, end: 'geo:' + q, distanceMeters: '60000', topCandidate: { type: 'in bus' } } }; };
  const y = findJourneys(pickYear(load(Array.from({ length: 40 }, (_, d) => [act(d, 9, '23.79,90.40', '24.34,90.40'), act(d, 18, '24.34,90.40', '23.79,90.40')]).flat()), 2026));
  assert.equal(y.journeys.length, 0); assert.equal(y.local.length, 80); assert.equal(y.order.length, 1);
});
