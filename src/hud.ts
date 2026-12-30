import type { Map as GL } from 'maplibre-gl';
import { AUTHOR, LINK, NAME } from './brand.ts';
import { clamp, smooth } from './geo.ts';
import { along, MODES, MONTHS, showsVehicle, totals, type Film, type Totals } from './film.ts';
import { drawVehicle } from './vehicles.ts';
import type { ColorBy } from './mapview.ts';

const FONT = '"Overpass Variable", Overpass, sans-serif';
const M = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const day = (t: number) => { const d = new Date(t); return `${d.getUTCDate()} ${M[d.getUTCMonth()]}`; };
const num = (n: number) => Math.round(n).toLocaleString('en-GB');
const cache = new WeakMap<Film, Totals>();
export const stripBox = (w: number, h: number) => { const s = scale(w, h), m = 24 * s; return { x: m, y: h - m - 6 * s, w: w - 2 * m, s }; };
const scale = (w: number, h: number) => clamp(Math.min(w / 700, h / 560), 0.72, 1.7) * (w < 480 ? 0.95 : 1);

/** Everything that isn't the map is painted here, so the saved video matches the screen exactly. */
export function drawHud(c: CanvasRenderingContext2D, w: number, h: number, film: Film, t: number, map: GL, by: ColorBy, clean = false) {
  const s = scale(w, h), pad = 24 * s, end = smooth(film.endAt - 1.2, film.endAt + 0.4, t), open = 1 - smooth(1.7, 2.7, t), mid = (1 - end) * (1 - open);
  const font = (size: number, wt = 500) => (c.font = `${wt} ${size * s}px ${FONT}`);
  c.clearRect(0, 0, w, h); c.textBaseline = 'alphabetic'; c.textAlign = 'left';
  const shade = (y0: number, y1: number, a: number) => { const g = c.createLinearGradient(0, y0, 0, y1); g.addColorStop(0, `rgba(3,16,26,${a})`); g.addColorStop(1, 'rgba(3,16,26,0)'); c.fillStyle = g; c.fillRect(0, Math.min(y0, y1), w, Math.abs(y1 - y0)); };
  shade(h, h - 170 * s, 0.72); shade(0, 110 * s, 0.5 * (1 - open));
  const total = cache.get(film) ?? cache.set(film, totals(film.year)).get(film)!;

  if (open > 0) {
    c.globalAlpha = open * smooth(0, 0.5, t); c.fillStyle = '#fff'; c.textAlign = 'center';
    font(150, 250); c.fillText(String(film.yearNo), w / 2, h / 2 + 34 * s); font(19, 450); c.fillText(`Everywhere I went, from ${film.year.homeName} and back`, w / 2, h / 2 + 74 * s, w - pad * 2);
    c.textAlign = 'left'; c.globalAlpha = 1;
  }

  // Vehicles ride at the tip of the line, turned the way it runs on screen
  for (const i of film.items) {
    if (i.t0 >= t || i.t1 <= t || !showsVehicle(i)) continue;
    const d = film.head(i, t) * i.len, at = along(i.leg.pts, i.cum, d), perPx = (40075 * Math.cos((at[1] * Math.PI) / 180)) / (512 * 2 ** map.getZoom());
    const a = map.project(along(i.leg.pts, i.cum, Math.max(0, d - perPx * 14 * s))), b = map.project(along(i.leg.pts, i.cum, Math.min(i.len, d + perPx * 8 * s))), p = map.project(at);
    const grow = smooth(i.t0, i.t0 + 0.25, t) * (1 - smooth(i.t1 - 0.2, i.t1, t));
    drawVehicle(c, i.leg.ride, p.x, p.y, Math.atan2(b.x - a.x, a.y - b.y), (i.leg.ride === 'plane' ? 46 : 31) * s * (0.4 + 0.6 * grow), i.color[by]);
  }

  // Place signs, one per stop
  for (const g of film.signs) {
    const a = smooth(g.t0, g.t0 + 0.35, t) * (1 - smooth(g.t1 - 0.3, g.t1, t)) * (1 - end); if (a <= 0) continue;
    const p = map.project(g.at); if (p.x < -40 || p.x > w + 40 || p.y < 0 || p.y > h) continue;
    font(20, 650); const wn = c.measureText(g.name).width; font(15, 450); const label = `${num(g.km)} km`, wk = c.measureText(label).width;
    const bw = Math.max(wn, wk) + 26 * s, bh = 53 * s, lift = 34 * s, x = clamp(p.x - bw / 2, 8 * s, w - bw - 8 * s), y = Math.max(8 * s, p.y - lift - bh) + (1 - a) * 8 * s;
    c.globalAlpha = a; c.strokeStyle = '#fff'; c.lineWidth = 1.5 * s; c.beginPath(); c.moveTo(p.x, y + bh); c.lineTo(p.x, p.y); c.stroke();
    c.fillStyle = '#04603f'; c.beginPath(); c.roundRect(x, y, bw, bh, 5 * s); c.fill();
    c.lineWidth = 1.3 * s; c.beginPath(); c.roundRect(x + 3 * s, y + 3 * s, bw - 6 * s, bh - 6 * s, 3 * s); c.stroke();
    c.fillStyle = '#fff'; font(20, 650); c.fillText(g.name, x + 13 * s, y + 25.5 * s); font(15, 450); c.fillText(label, x + 13 * s, y + 43 * s); c.globalAlpha = 1;
  }

  const now = film.dateAt(t), total1 = film.kmAt(t), dist = end > 0.5 ? Math.round(total1) : total1;
  let beat = film.beats[0]; for (const b of film.beats) { if (b.t0 - 0.4 > t) break; beat = b; }
  if (mid > 0) {
    c.globalAlpha = mid; c.fillStyle = '#fff';
    font(34, 300); c.fillText(day(now), pad, pad + 28 * s);
    font(17, 500); c.fillText(beat.title, pad, pad + 53 * s, w - pad * 2);
    odometer(c, dist, pad, h - pad - 72 * s, 36 * s); c.globalAlpha = 1;
  }

  if (end > 0) {
    const tall = h > w, x = pad * (tall ? 1 : 1.6), y = tall ? h * 0.53 : h * 0.24, col = tall ? w - 2 * x : Math.min(w * 0.36, 380 * s);
    c.globalAlpha = end;
    const g = tall ? c.createLinearGradient(0, h, 0, h * 0.4) : c.createLinearGradient(0, 0, w * 0.55, 0); g.addColorStop(0, 'rgba(3,16,26,.86)'); g.addColorStop(0.6, 'rgba(3,16,26,.6)'); g.addColorStop(1, 'rgba(3,16,26,0)'); c.fillStyle = g; c.fillRect(0, 0, w, h);
    c.fillStyle = '#fff'; font(76, 250); c.fillText(String(film.yearNo), x - 4 * s, y);
    odometer(c, dist, x, y + 22 * s, 42 * s);
    font(17, 450); let yy = y + 106 * s;
    const lines = [
      total.journeys ? `${total.journeys} ${total.journeys === 1 ? 'journey' : 'journeys'} to ${total.places} ${total.places === 1 ? 'place' : 'places'}` : `All of it around ${film.year.homeName}`,
      ...(total.journeys ? [`Furthest: ${total.farName}, ${num(total.farKm)} km from home`] : []),
      ...(total.bestDay.km ? [`Longest day: ${day(total.bestDay.date)}, ${num(total.bestDay.km)} km`] : []),
    ];
    for (const l of lines) { c.fillText(l, x, yy, col * (tall ? 1 : 1.25)); yy += 26 * s; }
    yy += 6 * s; let bx = x; const shownModes = total.modes.filter((m) => m.km / total.km > 0.004);
    const sum = shownModes.reduce((a, m) => a + m.km, 0);
    for (const m of shownModes) { const bw = (m.km / sum) * col; c.fillStyle = MODES[m.mode].color; c.fillRect(bx, yy, Math.max(1, bw - 2 * s), 5 * s); bx += bw; }
    yy += 27 * s; bx = x; font(14, 450);
    for (const m of shownModes) {
      const label = `${MODES[m.mode].name} ${num(m.km)}`, lw = c.measureText(label).width + 30 * s; if (bx + lw - 14 * s > x + col && bx > x) { bx = x; yy += 21 * s; }
      c.fillStyle = MODES[m.mode].color; c.fillRect(bx, yy - 9 * s, 9 * s, 9 * s); c.fillStyle = '#fff'; c.fillText(label, bx + 14 * s, yy); bx += lw;
    }
    c.globalAlpha = 1;
  }

  // Month strip: calendar, legend and progress in one
  const q = stripBox(w, h), y0 = Date.UTC(film.yearNo, 0, 1), y1 = Date.UTC(film.yearNo + 1, 0, 1), done = end > 0.5 ? 1 : (now - y0) / (y1 - y0);
  c.globalAlpha = 1 - open; font(12.5, 500);
  for (let i = 0; i < 12; i++) {
    const a = (Date.UTC(film.yearNo, i, 1) - y0) / (y1 - y0), b = (Date.UTC(film.yearNo, i + 1, 1) - y0) / (y1 - y0), xa = q.x + a * q.w, ww = (b - a) * q.w - 2 * s, fill = clamp((done - a) / (b - a), 0, 1);
    const color = by === 0 ? MONTHS[i] : '#e8f0f4';
    c.fillStyle = 'rgba(255,255,255,.24)'; c.fillRect(xa, q.y, ww, 4 * s); c.fillStyle = color; c.fillRect(xa, q.y, ww * fill, 4 * s);
    c.fillStyle = fill > 0 ? '#fff' : 'rgba(255,255,255,.62)'; c.fillText(q.w / s > 560 ? M[i].slice(0, 3) : M[i][0], xa, q.y - 7 * s);
  }
  if (by === 1 && mid > 0) { // transport key
    c.globalAlpha = mid; font(13, 500); c.textAlign = 'right'; let yy = q.y - 34 * s;
    for (const m of [...total.modes].reverse()) { c.fillStyle = '#fff'; c.fillText(MODES[m.mode].name, w - pad - 16 * s, yy); c.fillStyle = MODES[m.mode].color; c.fillRect(w - pad - 10 * s, yy - 9 * s, 10 * s, 10 * s); yy -= 19 * s; }
    c.textAlign = 'left';
  }
  if (clean) { // one quiet line: the app on the left, imagery on the right, stacked when narrow
    const map = 'Sentinel-2 cloudless 2024 by EOX (s2maps.eu), modified Copernicus Sentinel data. © OpenStreetMap contributors';
    c.globalAlpha = 0.85; c.fillStyle = '#fff'; font(8, 450); const wm = c.measureText(map).width; font(11, 650); const wn = c.measureText(NAME).width; font(11, 450); const tail = `by ${AUTHOR}   ${LINK}`, wl = c.measureText(tail).width, stack = wn + wl + wm + 36 * s > w - 2 * pad, y = h - (stack ? 13 : 7) * s;
    font(11, 650); c.fillText(NAME, pad, y); font(11, 450); c.fillText(tail, pad + wn + 4 * s, y);
    c.globalAlpha = 0.66; font(8, 450); c.textAlign = stack ? 'left' : 'right'; c.fillText(map, stack ? pad : w - pad, h - (stack ? 3.5 : 7) * s, w - 2 * pad); c.textAlign = 'left';
  }
  c.globalAlpha = 1;
}

/** A car's odometer: each wheel only turns while the one to its right rolls from 9 to 0. */
function odometer(c: CanvasRenderingContext2D, v: number, x: number, y: number, H: number) {
  const n = Math.max(5, String(Math.floor(v)).length), W = H * 0.64, g = H * 0.055;
  c.save(); c.font = `600 ${H * 0.72}px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'alphabetic';
  for (let i = 0; i <= n; i++) {
    const tenth = i === n, place = 10 ** (n - 1 - i), cx = x + i * (W + g) + (tenth ? g : 0);
    const val = tenth ? v * 10 : v / place, base = Math.floor(val + 1e-9), frac = val - base;
    const roll = tenth ? frac : clamp((frac * place - (place - 0.1)) / 0.1, 0, 1), d = base % 10;
    c.save(); c.beginPath(); c.roundRect(cx, y, W, H, H * 0.07); c.clip();
    c.fillStyle = tenth ? '#f4f7f8' : '#0c1a22'; c.fillRect(cx, y, W, H); c.fillStyle = tenth ? '#0c1a22' : '#fff';
    c.fillText(String(d), cx + W / 2, y + H * 0.76 - roll * H); c.fillText(String((d + 1) % 10), cx + W / 2, y + H * 1.76 - roll * H);
    const sh = c.createLinearGradient(0, y, 0, y + H); sh.addColorStop(0, 'rgba(0,0,0,.42)'); sh.addColorStop(0.3, 'rgba(0,0,0,0)'); sh.addColorStop(0.7, 'rgba(0,0,0,0)'); sh.addColorStop(1, 'rgba(0,0,0,.42)'); c.fillStyle = sh; c.fillRect(cx, y, W, H);
    c.restore();
  }
  c.textAlign = 'left'; c.fillStyle = '#fff'; c.font = `500 ${H * 0.46}px ${FONT}`; c.fillText('km', x + (n + 1) * (W + g) + g * 3, y + H * 0.76); c.restore();
}
