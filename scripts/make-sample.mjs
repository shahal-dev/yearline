// Builds public/sample-year.json: an invented traveller's year, written in the
// same shape as Google's Android export so it exercises the real importer.
// Routes come from the public OSRM demo server, one request per second.
import { writeFileSync } from 'node:fs';

const YEAR = 2026;
const TZ = 6; // hours
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const HOME = [90.4074, 23.7925];
const CITY = {
  work: [90.4256, 23.8155], cafe: [90.3742, 23.7461], campus: [90.3925, 23.7330], market: [90.4125, 23.7104],
  friend: [90.3667, 23.8069], lake: [90.4153, 23.7461], uttara: [90.3984, 23.8759], airport: [90.4043, 23.8517],
};
const P = {
  cox: [91.9750, 21.4270], inani: [92.0450, 21.2330], teknaf: [92.2980, 20.8640], ctg: [91.8250, 22.3590],
  sree: [91.7290, 24.3080], sylhet: [91.8687, 24.8949], jaflong: [92.0170, 25.1630], khag: [91.9847, 23.1193], sajek: [92.2930, 23.3820],
  kuakata: [90.1200, 21.8170], barisal: [90.3535, 22.7010], raj: [88.6040, 24.3740], pahar: [88.9770, 25.0310],
  bogra: [89.3770, 24.8480], panch: [88.5540, 26.3350], tetulia: [88.3420, 26.4870], khulna: [89.5600, 22.8200], mongla: [89.6080, 22.4900],
  ktmAir: [85.3591, 27.6966], ktm: [85.3120, 27.7150], pokhara: [83.9590, 28.2090], nagarkot: [85.5210, 27.7150],
};
const cache = new Map();
async function route(a, b) {
  const k = a + '|' + b;
  if (!cache.has(k)) {
    await sleep(1100);
    const r = await fetch(`https://router.project-osrm.org/route/v1/driving/${a};${b}?overview=full&geometries=geojson`);
    const j = await r.json();
    if (!j.routes) throw new Error(k + ' ' + JSON.stringify(j));
    cache.set(k, { km: j.routes[0].distance / 1000, pts: j.routes[0].geometry.coordinates });
  }
  return cache.get(k);
}
const hav = (a, b) => {
  const r = Math.PI / 180, s = Math.sin(((b[1] - a[1]) * r) / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(((b[0] - a[0]) * r) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(s));
};
const iso = (ms) => new Date(ms + TZ * 3600e3).toISOString().replace('Z', '+06:00');
const ll = (p) => `${p[1].toFixed(6)}°, ${p[0].toFixed(6)}°`;
const seg = [];
let now = Date.UTC(YEAR, 0, 1) - TZ * 3600e3, at = HOME;
const setClock = (m, d, h) => (now = Date.UTC(YEAR, m - 1, d, 0) + (h - TZ) * 3600e3);
function visit(until) {
  if (until <= now) return;
  seg.push({ startTime: iso(now), endTime: iso(until), visit: { hierarchyLevel: 0, probability: 0.9, topCandidate: { placeId: 'sample', semanticType: at === HOME ? 'HOME' : at === CITY.work ? 'WORK' : 'UNKNOWN', probability: 0.9, placeLocation: { latLng: ll(at) } } } });
  now = until;
}
async function go(b, kmh, type = 'IN_PASSENGER_VEHICLE') {
  const a = at;
  let pts, km;
  if (type === 'FLYING') { km = hav(a, b); pts = [a, b]; } else ({ km, pts } = await route(a, b));
  const dur = (km / kmh) * 3600e3, t0 = now, t1 = now + dur;
  // one fix every two minutes, like the phone export
  let acc = 0, next = 0; const path = [];
  const total = pts.reduce((s, p, i) => s + (i ? hav(pts[i - 1], p) : 0), 0);
  const step = total / Math.max(3, dur / 120e3);
  pts.forEach((p, i) => { if (i) acc += hav(pts[i - 1], p); if (acc >= next || i === pts.length - 1) { path.push({ point: ll(p), time: iso(t0 + (acc / total) * dur) }); next = acc + step; } });
  seg.push({ startTime: iso(t0), endTime: iso(t1), timelinePath: path });
  seg.push({ startTime: iso(t0), endTime: iso(t1), activity: { start: { latLng: ll(a) }, end: { latLng: ll(b) }, distanceMeters: km * 1000, probability: 0.9, topCandidate: { type, probability: 0.8 } } });
  at = b; now = t1;
}
const trips = [
  { m: 1, d: 15, days: 4, run: async (day) => { await go(P.cox, 48, 'IN_BUS'); await day(1, 9); await go(P.inani, 30); visit(now + 3 * 3600e3); await go(P.cox, 30); await day(2, 8); await go(P.teknaf, 34); visit(now + 2 * 3600e3); await go(P.cox, 34); await day(3, 10); await go(HOME, 46, 'IN_BUS'); } },
  { m: 3, d: 5, days: 3, run: async (day) => { await go(P.sree, 45, 'IN_TRAIN'); await day(1, 9); await go(P.sylhet, 40); visit(now + 5 * 3600e3); await go(P.jaflong, 35); visit(now + 3 * 3600e3); await go(P.sylhet, 35); await day(2, 11); await go(HOME, 45, 'IN_TRAIN'); } },
  { m: 4, d: 18, days: 7, run: async (day) => { await go(CITY.airport, 20); visit(now + 2 * 3600e3); await go(P.ktmAir, 560, 'FLYING'); await go(P.ktm, 18); await day(1, 8); await go(P.pokhara, 30, 'IN_BUS'); await day(4, 9); await go(P.ktm, 30, 'IN_BUS'); await day(5, 5); await go(P.nagarkot, 24); visit(now + 4 * 3600e3); await go(P.ktmAir, 24); await day(6, 14); await go(CITY.airport, 560, 'FLYING'); await go(HOME, 20); } },
  { m: 6, d: 12, days: 2, run: async (day) => { await go(P.barisal, 48, 'IN_BUS'); visit(now + 2 * 3600e3); await go(P.kuakata, 40, 'IN_BUS'); await day(2, 9); await go(HOME, 46, 'IN_BUS'); } },
  { m: 8, d: 20, days: 3, run: async (day) => { await go(P.khag, 42, 'IN_BUS'); visit(now + 2 * 3600e3); await go(P.sajek, 24); await day(2, 10); await go(P.khag, 24); visit(now + 2 * 3600e3); await go(HOME, 42, 'IN_BUS'); } },
  { m: 10, d: 9, days: 3, run: async (day) => { await go(P.raj, 50, 'IN_TRAIN'); await day(1, 9); await go(P.pahar, 36); visit(now + 2 * 3600e3); await go(P.bogra, 36); await day(2, 11); await go(HOME, 44, 'IN_BUS'); } },
  { m: 11, d: 13, days: 3, run: async (day) => { await go(P.panch, 48, 'IN_BUS'); await day(1, 5); await go(P.tetulia, 38); visit(now + 6 * 3600e3); await go(P.panch, 38); await day(2, 18); await go(HOME, 48, 'IN_BUS'); } },
  { m: 12, d: 10, days: 2, run: async (day) => { await go(P.khulna, 50, 'IN_BUS'); await day(1, 7); await go(P.mongla, 36); visit(now + 6 * 3600e3); await go(P.khulna, 36); await day(2, 10); await go(HOME, 50, 'IN_BUS'); } },
];
for (let doy = 1; doy <= 361; doy++) {
  const date = new Date(Date.UTC(YEAR, 0, doy)), m = date.getUTCMonth() + 1, d = date.getUTCDate(), wd = date.getUTCDay();
  const midnight = Date.UTC(YEAR, 0, doy) - TZ * 3600e3;
  const trip = trips.find((t) => t.m === m && t.d === d);
  if (trip) {
    visit(midnight + 6.5 * 3600e3);
    await trip.run(async (n, h) => visit(midnight + (n * 24 + h) * 3600e3));
    doy += trip.days; console.log('trip', m, d); continue;
  }
  if (now > midnight + 8 * 3600e3) continue;
  if (wd <= 4) { visit(midnight + (8.6 + rnd()) * 3600e3); await go(CITY.work, 14); visit(midnight + (17 + rnd()) * 3600e3); if (rnd() < 0.25) { await go([CITY.cafe, CITY.friend, CITY.lake][Math.floor(rnd() * 3)], 12); visit(now + 2 * 3600e3); } await go(HOME, 13); }
  else if (rnd() < 0.75) { visit(midnight + (11 + 3 * rnd()) * 3600e3); await go([CITY.campus, CITY.market, CITY.uttara, CITY.cafe][Math.floor(rnd() * 4)], 13); visit(now + 3 * 3600e3); await go(HOME, 14); }
}
writeFileSync('public/sample-year.json', JSON.stringify({ semanticSegments: seg }));
console.log(seg.length, 'segments');
