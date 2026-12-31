import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { km, mx, my, type LngLat } from './geo.ts';
import type { Year } from './journeys.ts';

interface Place { name: string; at: LngLat; reach: number }
const REACH: Record<string, number> = { city: 14, town: 8, village: 2.5, island: 5 };
let template: Promise<string> | undefined;
const tiles = new Map<string, Promise<Place[]>>();

function tile(z: number, x: number, y: number): Promise<Place[]> {
  const k = `${z}/${x}/${y}`;
  if (!tiles.has(k)) tiles.set(k, (async () => {
    template ??= fetch('https://tiles.openfreemap.org/planet', { signal: AbortSignal.timeout(8000) }).then((r) => r.json()).then((j) => j.tiles[0]).catch((e) => { template = undefined; throw e; });
    const url = (await template).replace('{z}', `${z}`).replace('{x}', `${x}`).replace('{y}', `${y}`);
    const layer = new VectorTile(new PbfReader(new Uint8Array(await (await fetch(url, { signal: AbortSignal.timeout(8000) })).arrayBuffer()))).layers.place;
    const out: Place[] = [];
    for (let i = 0; i < (layer?.length ?? 0); i++) {
      const f = layer.feature(i), p = f.properties, reach = REACH[String(p.class)];
      const name = String(p['name:en'] || p['name:latin'] || p.name || '');
      if (reach && name) out.push({ name, reach, at: (f.toGeoJSON(x, y, z).geometry as any).coordinates });
    }
    return out;
  })().catch(() => { tiles.delete(k); return []; })); // try again next time
  return tiles.get(k)!;
}

/** Names come from the same map tiles the film uses, so nothing extra leaves the browser. */
export async function placeName(p: LngLat): Promise<string> {
  const lng = ((p[0] + 540) % 360) - 180, q: LngLat = [lng, p[1]], found: Place[] = [];
  for (const z of [7, 9, 11]) {
    const n = 2 ** z, x = mx(lng) * n, y = my(p[1]) * n, fx = Math.floor(x), fy = Math.floor(y);
    const xs = x - fx < 0.3 ? [fx - 1, fx] : x - fx > 0.7 ? [fx, fx + 1] : [fx], ys = y - fy < 0.3 ? [fy - 1, fy] : y - fy > 0.7 ? [fy, fy + 1] : [fy];
    const got = await Promise.all(xs.flatMap((a) => ys.map((b) => tile(z, ((a % n) + n) % n, b))));
    found.push(...got.flat());
  }
  const best = found.map((f) => ({ f, s: km(f.at, q) / f.reach })).sort((a, b) => a.s - b.s)[0];
  return best && km(best.f.at, q) < 60 ? best.f.name : `${Math.abs(p[1]).toFixed(1)}°${p[1] < 0 ? 'S' : 'N'} ${Math.abs(lng).toFixed(1)}°${lng < 0 ? 'W' : 'E'}`;
}

export async function namePlaces(y: Year) {
  y.homeName = await placeName(y.home);
  const stops = new Set(y.journeys.flatMap((j) => [j.far, j.edge, ...j.steps.flatMap((s) => (s.stop ? [s.stop] : []))]));
  const list = [...stops]; let i = 0;
  await Promise.all(Array.from({ length: 4 }, async () => { while (i < list.length) { const s = list[i++]; s.name = await placeName(s.at); } }));
}
