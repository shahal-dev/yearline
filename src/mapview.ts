import { Map as GL, setWorkerUrl, type GeoJSONSource, type ExpressionSpecification } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import 'maplibre-gl/dist/maplibre-gl.css';
import { clamp, mx, my } from './geo.ts';
import { headLine, showsVehicle, type Film } from './film.ts';

setWorkerUrl(workerUrl);
export const CREDIT = 'Sentinel-2 cloudless 2024 by EOX (s2maps.eu), contains modified Copernicus Sentinel data 2024. Roads and names © OpenStreetMap contributors, OpenMapTiles, OpenFreeMap';
const SAT = (z: number, x: number, y: number) => `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/g/${z}/${y}/${x}.jpg`;
export type ColorBy = 0 | 1 | 2;
const fc = (features: any[]) => ({ type: 'FeatureCollection' as const, features });
const width = (k: number, add = 0): ExpressionSpecification => ['interpolate', ['linear'], ['zoom'], 2, 0.9 * k + add, 7, 1.25 * k + add, 13, 1.9 * k + add];

export class MapView {
  map: GL; film?: Film; ready: Promise<void>;
  private shown = 0; private order: Film['items'] = []; private busy: Promise<unknown> = Promise.resolve(); private pending = false;
  private warmed = new Set<string>(); private loading = 0; private lit = false; private wasEmpty = true; private lastT = -1;

  constructor(el: HTMLElement, pixelRatio?: number) {
    this.map = new GL({
      container: el, attributionControl: false, interactive: false, fadeDuration: 0, maxPitch: 60, pixelRatio, center: [90, 20], zoom: 1.6,
      canvasContextAttributes: { antialias: true, preserveDrawingBuffer: pixelRatio !== undefined },
      style: {
        version: 8, projection: { type: 'globe' },
        sky: { 'sky-color': '#0b2a3c', 'horizon-color': '#7fb4c9', 'fog-color': '#12303f', 'sky-horizon-blend': 0.6, 'horizon-fog-blend': 0.7, 'fog-ground-blend': 0.85, 'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 0.9, 5, 0.5, 7, 0] },
        sources: {
          sat: { type: 'raster', tileSize: 256, maxzoom: 14, tiles: [SAT('{z}' as any, '{x}' as any, '{y}' as any)] },
          osm: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' },
          done: { type: 'geojson', data: fc([]), tolerance: 0.2 },
          live: { type: 'geojson', data: fc([]), tolerance: 0.2 },
        },
        layers: [
          { id: 'bg', type: 'background', paint: { 'background-color': '#061721' } },
          { id: 'sat', type: 'raster', source: 'sat', paint: { 'raster-saturation': -0.22, 'raster-brightness-max': 0.86, 'raster-contrast': 0.08, 'raster-fade-duration': 0 } },
          { id: 'border', type: 'line', source: 'osm', 'source-layer': 'boundary', filter: ['all', ['==', ['get', 'admin_level'], 2], ['!=', ['get', 'maritime'], 1]], paint: { 'line-color': '#fff', 'line-opacity': ['interpolate', ['linear'], ['zoom'], 2, 0.16, 6, 0.34, 11, 0.2], 'line-width': 0.7 } },
          { id: 'road', type: 'line', source: 'osm', 'source-layer': 'transportation', minzoom: 7, filter: ['in', ['get', 'class'], ['literal', ['motorway', 'trunk', 'primary', 'secondary']]], paint: { 'line-color': '#fff', 'line-opacity': ['interpolate', ['linear'], ['zoom'], 7, 0, 9, 0.12, 13, 0.24], 'line-width': 0.6 } },
          { id: 'done-under', type: 'line', source: 'done', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#03101a', 'line-width': width(1, 1.6), 'line-opacity': 0 } },
          { id: 'done', type: 'line', source: 'done', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'c0'], 'line-width': width(1), 'line-opacity': 0 } },
          { id: 'live-glow', type: 'line', source: 'live', filter: ['==', ['geometry-type'], 'LineString'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'c0'], 'line-width': width(1, 7), 'line-blur': 7, 'line-opacity': 0.42 } },
          { id: 'live', type: 'line', source: 'live', filter: ['==', ['geometry-type'], 'LineString'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'c0'], 'line-width': width(1.25) } },
          { id: 'head', type: 'circle', source: 'live', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 3.4, 'circle-color': '#fff', 'circle-stroke-color': ['get', 'c0'], 'circle-stroke-width': 1.6 } },
        ] as any,
      },
    });
    this.ready = new Promise((ok) => this.map.once('load', () => ok()));
  }

  async setFilm(f: Film) {
    await this.ready;
    this.order = [...f.items].sort((a, b) => a.t1 - b.t1);
    this.map.removeFeatureState({ source: 'done' }); this.shown = 0; this.lit = false; this.lastT = -1; this.film = f;
    await (this.map.getSource('done') as GeoJSONSource).setData(fc(this.order.map((i, k) => ({ type: 'Feature', id: k + 1, properties: { c0: i.color[0], c1: i.color[1], c2: i.color[2], gap: i.leg.mode === 'gap' ? 1 : 0 }, geometry: { type: 'LineString', coordinates: i.leg.pts } }))));
    this.light(false);
  }
  setColor(c: ColorBy) {
    const e: ExpressionSpecification = ['get', `c${c}`];
    for (const l of ['done', 'live', 'live-glow']) this.map.setPaintProperty(l, 'line-color', e);
    this.map.setPaintProperty('head', 'circle-stroke-color', e);
  }
  /** Finished lines sit back during the film and brighten for the closing shot. */
  private light(end: boolean) {
    const on = (v: number): ExpressionSpecification => ['case', ['boolean', ['feature-state', 'on'], false], ['case', ['==', ['get', 'gap'], 1], v * 0.3, v], 0];
    this.map.setPaintProperty('done', 'line-opacity', on(end ? 0.95 : 0.72)); this.map.setPaintProperty('done-under', 'line-opacity', on(end ? 0.3 : 0.22));
    this.lit = end;
  }

  /** Put the map exactly where the film is at time t. */
  seek(t: number, moveCamera = true): Promise<unknown> {
    const f = this.film; if (!f) return Promise.resolve();
    if (moveCamera) this.map.jumpTo(f.cam(t));
    const n = this.order.length;
    while (this.shown < n && this.order[this.shown].t1 <= t) this.map.setFeatureState({ source: 'done', id: ++this.shown }, { on: true });
    while (this.shown > 0 && this.order[this.shown - 1].t1 > t) this.map.setFeatureState({ source: 'done', id: this.shown-- }, { on: false });
    if (t >= f.endAt - 0.5 !== this.lit) this.light(!this.lit);
    if (t === this.lastT && !this.pending) return this.busy;
    if (this.pending) return this.busy; // one update in flight at a time
    this.lastT = t; const feats: any[] = [];
    for (let k = this.shown; k < n; k++) {
      const i = this.order[k]; if (i.t0 >= t || i.t1 <= t) continue;
      const line = headLine(i, f.head(i, t)), properties = { c0: i.color[0], c1: i.color[1], c2: i.color[2] };
      if (line.length > 1) feats.push({ type: 'Feature', properties, geometry: { type: 'LineString', coordinates: line } });
      if (!showsVehicle(i)) feats.push({ type: 'Feature', properties, geometry: { type: 'Point', coordinates: line.at(-1) } });
    }
    if (!feats.length && this.wasEmpty) return this.busy;
    this.wasEmpty = !feats.length; this.pending = true;
    return (this.busy = (this.map.getSource('live') as GeoJSONSource).setData(fc(feats)).finally(() => (this.pending = false)));
  }

  /** Fetch imagery the camera is about to need, so shots don't open on blurry ground. */
  warm(t: number) {
    if (!this.film || this.loading > 16) return;
    const { center, zoom } = this.film.cam(Math.min(t, this.film.dur)), z = clamp(Math.round(zoom + 1), 0, 14), n = 2 ** z, el = this.map.getContainer();
    const cx = mx(center[0]) * n, cy = my(center[1]) * n, px = 256 * 2 ** (zoom + 1 - z), rx = el.clientWidth / px / 2, ry = el.clientHeight / px / 2;
    for (let y = Math.floor(cy - ry * 1.3); y <= cy + ry; y++) for (let x = Math.floor(cx - rx); x <= cx + rx; x++) {
      const k = `${z}/${x}/${y}`; if (y < 0 || y >= n || this.warmed.has(k) || this.loading > 40) continue;
      this.warmed.add(k); this.loading++;
      fetch(SAT(z, ((x % n) + n) % n, y)).then((r) => r.arrayBuffer()).catch(() => this.warmed.delete(k)).finally(() => this.loading--);
    }
  }
  settled(ms: number): Promise<void> {
    return new Promise((ok) => {
      const end = Date.now() + ms, look = () => (this.map.areTilesLoaded() || Date.now() > end ? ok() : setTimeout(look, 6));
      look();
    });
  }
}
