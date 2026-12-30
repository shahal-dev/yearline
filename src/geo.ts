export type LngLat = [number, number];
const R = Math.PI / 180;

export function km(a: LngLat, b: LngLat): number {
  const s = Math.sin(((b[1] - a[1]) * R) / 2) ** 2 + Math.cos(a[1] * R) * Math.cos(b[1] * R) * Math.sin(((b[0] - a[0]) * R) / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(s)));
}
export const pathKm = (p: LngLat[]) => p.reduce((s, q, i) => s + (i ? km(p[i - 1], q) : 0), 0);
export const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
export const mx = (lng: number) => (lng + 180) / 360;
export const my = (lat: number) => 0.5 - Math.log(Math.tan(Math.PI / 4 + (clamp(lat, -85, 85) * R) / 2)) / (2 * Math.PI);
export const toLng = (x: number) => x * 360 - 180;
export const toLat = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) / Math.PI) * 180;

/** Move `lng` onto the copy of the world nearest to `ref`, so paths never jump across the date line. */
export const near = (lng: number, ref: number) => lng - Math.round((lng - ref) / 360) * 360;

export function greatCircle(a: LngLat, b: LngLat): LngLat[] {
  const n = clamp(Math.round(km(a, b) / 40), 2, 160);
  const v = (p: LngLat) => [Math.cos(p[1] * R) * Math.cos(p[0] * R), Math.cos(p[1] * R) * Math.sin(p[0] * R), Math.sin(p[1] * R)];
  const A = v(a), B = v(b), d = Math.acos(clamp(A[0] * B[0] + A[1] * B[1] + A[2] * B[2], -1, 1));
  if (d < 1e-6) return [a, b];
  const out: LngLat[] = [];
  for (let i = 0; i <= n; i++) {
    const f = i / n, s = Math.sin((1 - f) * d) / Math.sin(d), t = Math.sin(f * d) / Math.sin(d);
    const [x, y, z] = [0, 1, 2].map((k) => s * A[k] + t * B[k]);
    out.push([near(Math.atan2(y, x) / R, out.at(-1)?.[0] ?? a[0]), Math.atan2(z, Math.hypot(x, y)) / R]);
  }
  return out;
}

/** Douglas-Peucker; tolerance in metres. */
export function simplify(p: LngLat[], tol: number): LngLat[] {
  if (p.length < 3) return p;
  const keep = new Uint8Array(p.length); keep[0] = keep[p.length - 1] = 1;
  const kx = Math.cos(p[0][1] * R) * 111320, ky = 110540, stack = [[0, p.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop()!;
    const dx = (p[j][0] - p[i][0]) * kx, dy = (p[j][1] - p[i][1]) * ky, L = dx * dx + dy * dy;
    let best = 0, at = -1;
    for (let k = i + 1; k < j; k++) {
      const ex = (p[k][0] - p[i][0]) * kx, ey = (p[k][1] - p[i][1]) * ky, t = L ? clamp((ex * dx + ey * dy) / L, 0, 1) : 0;
      const d = Math.hypot(ex - t * dx, ey - t * dy);
      if (d > best) { best = d; at = k; }
    }
    if (best > tol) { keep[at] = 1; stack.push([i, at], [at, j]); }
  }
  return p.filter((_, i) => keep[i]);
}
