import { LngLat, type Map as GL } from 'maplibre-gl';
import { AUTHOR, LINK, NAME } from './brand.ts';
import { clamp, smooth } from './geo.ts';
import { along, MODES, MONTHS, showsVehicle, totals, type Beat, type Film, type Totals } from './film.ts';
import { drawVehicle } from './vehicles.ts';
import type { Ride } from './timeline.ts';
import type { ColorBy } from './mapview.ts';

type C = CanvasRenderingContext2D;
type Rect = [number, number, number, number];
const FONT = '"Overpass Variable", Overpass, sans-serif';
const M = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const day = (t: number) => { const d = new Date(t); return `${d.getUTCDate()} ${M[d.getUTCMonth()]}`; };
const num = (n: number) => Math.round(n).toLocaleString('en-GB');
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);
const totalsOf = new WeakMap<Film, Totals>(), captions = new WeakMap<Beat, string>();
const scale = (w: number, h: number) => clamp(Math.min(w / 700, h / 560), 0.72, 1.7) * (w < 480 ? 0.95 : 1);
export const stripBox = (w: number, h: number) => { const s = scale(w, h), m = 24 * s; return { x: m, y: h - m - 6 * s, w: w - 2 * m, s }; };

/** Baseline of the lowest caption line when nothing is in the way */
export const captionLine = (w: number, h: number) => { const q = stripBox(w, h); return q.y - (h > w ? h * 0.05 : 27 * q.s); };

/** "15 to 18 January", or "30 January to 2 February" */
export function dates(a: number, b: number): string {
  const p = new Date(a), q = new Date(b);
  if (day(a) === day(b)) return day(a);
  return p.getUTCMonth() === q.getUTCMonth() ? `${p.getUTCDate()} to ${day(b)}` : `${day(a)} to ${day(b)}`;
}
const WORD: Partial<Record<Ride, string>> = { plane: 'plane', train: 'train', bus: 'bus', car: 'car', motorcycle: 'motorcycle', bike: 'bicycle', boat: 'boat' };
function caption(b: Beat): string {
  const j = b.journey; if (!j) return 'Everyday travel';
  const by = new Map<string, number>(); let hole = false;
  for (const l of j.legs) { const n = WORD[l.ride]; if (n) by.set(n, (by.get(n) ?? 0) + l.km); if (l.mode === 'gap') hole = true; }
  const r = [...by].filter(([, d]) => d > j.km * 0.03).sort((x, y) => y[1] - x[1]).map(([n]) => n), how = r.length > 1 ? `${r.slice(0, -1).join(', ')} and ${r.at(-1)}` : r[0];
  return `${dates(j.start, j.end)}${how ? `, by ${how}` : ''}${hole ? ', part estimated' : ''}`;
}

/** Everything that isn't the map is painted here, so the saved video matches the screen exactly.
 *  `room` keeps the text clear of on-screen buttons and is zero in saved videos. */
export function drawHud(c: C, w: number, h: number, film: Film, t: number, map: GL, by: ColorBy, clean = false, room = { top: 0, bottom: 0 }) {
  const s = scale(w, h), tall = h > w, k = tall ? w / 400 : s * 0.95, pad = 24 * s, q = stripBox(w, h);
  const end = smooth(film.endAt - 1.2, film.endAt + 0.4, t), open = 1 - smooth(1.7, 2.7, t), mid = (1 - end) * (1 - open);
  const font = (size: number, wt = 500) => (c.font = `${wt} ${size}px ${FONT}`);
  const glow = (on: boolean) => { c.shadowColor = on ? 'rgba(2,12,20,.85)' : 'transparent'; c.shadowBlur = on ? 9 * k * (clean ? 2 : 1) : 0; c.shadowOffsetY = on ? 1.5 * k : 0; };
  const line = (text: string, x: number, y: number, size: number, wt: number, max = w - 2 * pad) => { font(size, wt); const m = c.measureText(text).width; if (m > max) font((size * max) / m, wt); c.fillText(text, x, y); };
  c.clearRect(0, 0, w, h); c.textBaseline = 'alphabetic'; c.textAlign = 'left'; glow(false);
  const shade = (y0: number, y1: number, a: number) => { const g = c.createLinearGradient(0, y0, 0, y1); g.addColorStop(0, `rgba(3,16,26,${a})`); g.addColorStop(1, 'rgba(3,16,26,0)'); c.fillStyle = g; c.fillRect(0, Math.min(y0, y1), w, Math.abs(y1 - y0)); };
  const cap = captionLine(w, h) - room.bottom;
  const top = (tall ? h * 0.075 : 14 * s) + room.top;
  shade(h, cap - 130 * k, 0.8); shade(0, top + 120 * k, 0.62 * (1 - open));
  const total = totalsOf.get(film) ?? totalsOf.set(film, totals(film.year)).get(film)!;

  if (open > 0) {
    c.globalAlpha = open * smooth(0, 0.5, t); c.fillStyle = '#fff'; c.textAlign = 'center'; glow(true);
    line(String(film.yearNo), w / 2, h / 2 + 34 * s, 150 * s, 250); line(`Everywhere I went, from ${film.year.homeName} and back`, w / 2, h / 2 + 74 * s, 19 * s, 450);
    glow(false); c.textAlign = 'left'; c.globalAlpha = 1;
  }

  // On the globe, skip anything round the far side
  const hidden = (at: [number, number]) => { const f = (map as any).transform?.isLocationOccluded; return typeof f === 'function' && map.getZoom() < 6 && !!f.call((map as any).transform, new LngLat(at[0], at[1])); };

  // Vehicles ride at the tip of the line, turned the way it runs on screen
  for (const i of film.items) {
    if (i.t0 >= t || i.t1 <= t || !showsVehicle(i)) continue;
    const d = film.head(i, t) * i.len, at = along(i.leg.pts, i.cum, d), perPx = (40075 * Math.cos((at[1] * Math.PI) / 180)) / (512 * 2 ** map.getZoom());
    const a = map.project(along(i.leg.pts, i.cum, Math.max(0, d - perPx * 14 * s))), b = map.project(along(i.leg.pts, i.cum, Math.min(i.len, d + perPx * 8 * s))), p = map.project(at);
    if (hidden(at)) continue;
    const grow = smooth(i.t0, i.t0 + 0.25, t) * (1 - smooth(i.t1 - 0.2, i.t1, t));
    drawVehicle(c, i.leg.ride, p.x, p.y, Math.atan2(b.x - a.x, a.y - b.y), (i.leg.ride === 'plane' ? 46 : 31) * s * (0.4 + 0.6 * grow), i.color[by]);
  }

  // Place names stay up for the whole journey; the closing shot names every destination
  const taken: Rect[] = [[0, 0, w, top + 88 * k], [0, cap - (end > 0.5 ? 112 : 78) * k, w, h]];
  const clash = (r: Rect) => taken.some((o) => r[0] < o[2] && r[2] > o[0] && r[1] < o[3] && r[3] > o[1]);
  const named = new Set<string>(), size = 17 * k;
  for (const g of film.labels) {
    const a = smooth(g.t0, g.t0 + 0.35, t) * (1 - smooth(g.t1 - 0.3, g.t1, t)); if (a <= 0 || named.has(g.name) || hidden(g.at)) continue;
    const p = map.project(g.at); if (p.x < 0 || p.x > w || p.y < 0 || p.y > h) continue;
    font(size, 650); const tw = c.measureText(g.name).width, gap = 11 * k;
    // above first, so labels hold still while the camera moves; other sides only once it has settled
    const spots: [number, number][] = [[p.x - tw / 2, p.y - gap], ...(end > 0.5 ? ([[p.x + gap, p.y + size * 0.35], [p.x - gap - tw, p.y + size * 0.35], [p.x - tw / 2, p.y + gap + size * 0.8]] as [number, number][]) : [])];
    const fits = spots.map(([x, y]) => [clamp(x, 6 * k, w - tw - 6 * k), y] as const).find(([x, y]) => !clash([x - 3, y - size, x + tw + 3, y + 4]));
    c.globalAlpha = a; c.fillStyle = '#fff'; c.strokeStyle = g.color[by]; c.lineWidth = 2 * k; c.beginPath(); c.arc(p.x, p.y, 3.6 * k, 0, 7); c.fill(); c.stroke();
    if (fits) { named.add(g.name); taken.push([fits[0] - 3, fits[1] - size, fits[0] + tw + 3, fits[1] + 4]); glow(true); c.fillText(g.name, fits[0], fits[1]); glow(false); }
    c.globalAlpha = 1;
  }

  const now = film.dateAt(t), run = film.kmAt(t);
  let beat = film.beats[0]; for (const b of film.beats) { if (b.t0 - 0.4 > t) break; beat = b; }
  c.textAlign = 'center'; c.fillStyle = '#fff'; glow(true);
  if (open < 1) { // distance and date, always in the same place
    c.globalAlpha = 1 - open; counter(c, end > 0.5 ? Math.round(run) : run, w / 2, top + 50 * k, 60 * k);
    const a = M[new Date(total.first).getUTCMonth()], b = M[new Date(total.last).getUTCMonth()];
    line(end > 0.5 ? `${a === b ? a : `${a} to ${b}`} ${film.yearNo}` : `${day(now)} ${film.yearNo}`, w / 2, top + 77 * k, 21 * k, 550);
  }
  if (mid > 0 && beat.kind !== 'open' && beat.kind !== 'end') {
    const fade = smooth(beat.t0 - 0.4, beat.t0, t), same = film.beats[film.beats.indexOf(beat) - 1]?.title === beat.title;
    c.globalAlpha = clamp(1 - end * 2.2, 0, 1) * (1 - open) * (same ? 1 : fade);
    const mine = film.items.filter((i) => (beat.journey ? i.beat.journey === beat.journey : i.beat === beat)), d = mine.reduce((n, i) => n + i.leg.km * film.head(i, t), 0);
    if (!captions.has(beat)) captions.set(beat, caption(beat));
    line(beat.title, w / 2, cap - 51 * k, 28 * k, 700);
    c.fillStyle = mine[0]?.color[by] ?? '#fff'; line(`+${num(d)} km`, w / 2, cap - 23 * k, 25 * k, 700);
    c.fillStyle = '#fff'; line(captions.get(beat)!, w / 2, cap, 15.5 * k, 500);
  }
  if (end > 0.5) { // only once the last caption has gone
    c.globalAlpha = (end - 0.5) * 2;
    const stats: [number, string][] = [[total.journeys, plural(total.journeys, 'journey', 'journeys')], ...(total.flights ? ([[total.flights, plural(total.flights, 'flight', 'flights')]] as [number, string][]) : []), ...(total.places ? ([[total.places, plural(total.places, 'place', 'places')]] as [number, string][]) : [])];
    const col = Math.min((w - 2 * pad) / stats.length, 150 * k);
    if (total.journeys) stats.forEach(([n, label], i) => { const x = w / 2 + (i - (stats.length - 1) / 2) * col; line(num(n), x, cap - 67 * k, 46 * k, 700); line(label, x, cap - 46 * k, 18 * k, 600); });
    if (total.journeys) line(`Furthest: ${total.farName}, ${num(total.farKm)} km from home`, w / 2, cap - 20 * k, 15.5 * k, 500);
    line(total.modes.filter((m) => m.km / total.km > 0.004).map((m) => `${MODES[m.mode].name} ${num(m.km)} km`).join('    '), w / 2, cap, 14 * k, 500);
  }
  glow(false); c.textAlign = 'left'; c.globalAlpha = 1;

  // Month strip: calendar, legend and progress in one
  const y0 = Date.UTC(film.yearNo, 0, 1), y1 = Date.UTC(film.yearNo + 1, 0, 1), done = end > 0.5 ? 1 : (now - y0) / (y1 - y0);
  c.globalAlpha = 1 - open; font(12.5 * s, 500);
  for (let i = 0; i < 12; i++) {
    const a = (Date.UTC(film.yearNo, i, 1) - y0) / (y1 - y0), b = (Date.UTC(film.yearNo, i + 1, 1) - y0) / (y1 - y0), xa = q.x + a * q.w, ww = (b - a) * q.w - 2 * s, fill = clamp((done - a) / (b - a), 0, 1);
    c.fillStyle = 'rgba(255,255,255,.24)'; c.fillRect(xa, q.y, ww, 4 * s); c.fillStyle = by === 0 ? MONTHS[i] : '#e8f0f4'; c.fillRect(xa, q.y, ww * fill, 4 * s);
    c.fillStyle = fill > 0 ? '#fff' : 'rgba(255,255,255,.62)'; c.fillText(q.w / s > 560 ? M[i].slice(0, 3) : M[i][0], xa, q.y - 7 * s);
  }
  if (by === 1 && mid > 0) { // transport key
    c.globalAlpha = mid; font(13 * s, 500); c.textAlign = 'right'; let yy = cap - (tall ? 100 * k : 0);
    for (const m of [...total.modes].reverse()) { c.fillStyle = '#fff'; c.fillText(MODES[m.mode].name, w - pad - 16 * s, yy); c.fillStyle = MODES[m.mode].color; c.fillRect(w - pad - 10 * s, yy - 9 * s, 10 * s, 10 * s); yy -= 19 * s; }
    c.textAlign = 'left';
  }
  if (clean) { // one quiet line: the app on the left, imagery on the right, stacked when narrow
    const credit = 'Sentinel-2 cloudless 2024 by EOX (s2maps.eu), modified Copernicus Sentinel data. © OpenStreetMap contributors', tail = `by ${AUTHOR}   ${LINK}`;
    c.globalAlpha = 0.85; c.fillStyle = '#fff'; font(8 * s, 450); const wm = c.measureText(credit).width; font(11 * s, 650); const wn = c.measureText(NAME).width; font(11 * s, 450);
    const stack = wn + c.measureText(tail).width + wm + 36 * s > w - 2 * pad, y = h - (stack ? 13 : 7) * s;
    font(11 * s, 650); c.fillText(NAME, pad, y); font(11 * s, 450); c.fillText(tail, pad + wn + 4 * s, y);
    c.globalAlpha = 0.66; font(8 * s, 450); c.textAlign = stack ? 'left' : 'right'; c.fillText(credit, stack ? pad : w - pad, h - (stack ? 3.5 : 7) * s, w - 2 * pad); c.textAlign = 'left';
  }
  c.globalAlpha = 1;
}

/** The big distance. Digits roll like a car's odometer: each turns only as the one to its right passes 9. */
function counter(c: C, v: number, x: number, y: number, size: number) {
  const text = num(Math.floor(v)); c.save(); c.font = `700 ${size}px ${FONT}`;
  const dw = c.measureText('0').width * 1.02, sep = c.measureText(',').width; c.font = `650 ${size * 0.5}px ${FONT}`; const unit = c.measureText('km').width;
  const width = [...text].reduce((n, ch) => n + (ch === ',' ? sep : dw), 0) + size * 0.16 + unit; let cx = x - width / 2, place = 10 ** (text.replace(/,/g, '').length - 1);
  c.textAlign = 'left'; c.fillText('km', cx + width - unit, y); c.font = `700 ${size}px ${FONT}`; c.textAlign = 'center';
  for (const ch of text) {
    if (ch === ',') { c.fillText(',', cx + sep / 2, y); cx += sep; continue; }
    const val = v / place, d = Math.floor(val + 1e-9) % 10, frac = val - Math.floor(val + 1e-9), roll = clamp((frac * place - (place - 1)) / 1, 0, 1), turn = place === 1 ? frac : roll;
    c.save(); c.beginPath(); c.rect(cx - dw * 0.1, y - size * 0.84, dw * 1.2, size * 0.98); c.clip();
    c.fillText(String(d), cx + dw / 2, y - turn * size); if (turn > 0) c.fillText(String((d + 1) % 10), cx + dw / 2, y + size - turn * size);
    c.restore(); cx += dw; place /= 10;
  }
  c.restore();
}
