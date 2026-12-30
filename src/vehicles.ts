import type { Ride } from './timeline.ts';

// Seen from above, nose pointing up, drawn in a box about 40 units tall.
const INK = '#07202e';
type C = CanvasRenderingContext2D;
const box = (c: C, x: number, y: number, w: number, h: number, r: number | number[]) => { c.beginPath(); c.roundRect(x, y, w, h, r); };
const body = (c: C) => { c.fillStyle = '#fff'; c.strokeStyle = INK; c.lineWidth = 1.6; c.lineJoin = 'round'; c.stroke(); c.fill(); };
const glass = (c: C, x: number, y: number, w: number, h: number, r: number | number[]) => { box(c, x, y, w, h, r); c.fillStyle = INK; c.fill(); };

const DRAW: Partial<Record<Ride, (c: C, tint: string) => void>> = {
  plane(c, tint) {
    c.beginPath(); c.moveTo(0, -21); c.bezierCurveTo(2.6, -19, 2.9, -14, 2.9, -7); c.lineTo(20, 5); c.lineTo(20, 9); c.lineTo(2.9, 3.6); c.lineTo(2.2, 13); c.lineTo(7.4, 17.4); c.lineTo(7.4, 20); c.lineTo(0, 18);
    c.lineTo(-7.4, 20); c.lineTo(-7.4, 17.4); c.lineTo(-2.2, 13); c.lineTo(-2.9, 3.6); c.lineTo(-20, 9); c.lineTo(-20, 5); c.lineTo(-2.9, -7); c.bezierCurveTo(-2.9, -14, -2.6, -19, 0, -21); c.closePath(); body(c);
    c.fillStyle = tint; c.fillRect(-0.9, 8, 1.8, 9); glass(c, -1.5, -17, 3, 1.8, 0.8);
  },
  car(c, tint) { box(c, -6.5, -13, 13, 26, [5, 5, 4, 4]); body(c); glass(c, -5, -6, 10, 5, [2.5, 2.5, 1, 1]); glass(c, -4.6, 6, 9.2, 3, [1, 1, 2, 2]); c.fillStyle = tint; c.fillRect(-4, 0.4, 8, 4.4); },
  bus(c, tint) { box(c, -7, -19, 14, 38, 3); body(c); glass(c, -5.6, -17.2, 11.2, 4, [2, 2, 0.6, 0.6]); c.fillStyle = tint; c.fillRect(-4.4, -9, 8.8, 7); c.fillRect(-4.4, 3, 8.8, 7); glass(c, -4.6, 15, 9.2, 1.8, 0.6); },
  train(c, tint) { box(c, -5.6, 3, 11.2, 18, 2); body(c); box(c, -5.6, -21, 11.2, 23, [6, 6, 2, 2]); body(c); glass(c, -3.6, -17, 7.2, 3.6, [3, 3, 0.8, 0.8]); c.fillStyle = tint; c.fillRect(-1.3, -10, 2.6, 10); c.fillRect(-1.3, 6, 2.6, 12); },
  motorcycle(c, tint) { box(c, -2.2, -15, 4.4, 30, 2.2); body(c); box(c, -8, -8.4, 16, 2.6, 1.3); body(c); c.beginPath(); c.ellipse(0, 1.5, 4.6, 6, 0, 0, 7); body(c); c.beginPath(); c.arc(0, -0.5, 2.6, 0, 7); c.fillStyle = tint; c.fill(); },
  bike(c, tint) { box(c, -1.4, -15, 2.8, 30, 1.4); body(c); box(c, -6.5, -8, 13, 2, 1); body(c); c.beginPath(); c.ellipse(0, 1.5, 4, 4.8, 0, 0, 7); body(c); c.beginPath(); c.arc(0, 0.5, 2.3, 0, 7); c.fillStyle = tint; c.fill(); },
  boat(c, tint) { c.beginPath(); c.moveTo(0, -20); c.bezierCurveTo(6, -13, 8, -5, 7.4, 16); c.quadraticCurveTo(0, 19.5, -7.4, 16); c.bezierCurveTo(-8, -5, -6, -13, 0, -20); body(c); glass(c, -4.4, -4, 8.8, 4, [2, 2, 0.6, 0.6]); c.fillStyle = tint; c.fillRect(-4.4, 2, 8.8, 9); },
};
export const hasVehicle = (r: Ride) => r in DRAW;

export function drawVehicle(c: C, ride: Ride, x: number, y: number, angle: number, size: number, tint: string) {
  const d = DRAW[ride]; if (!d || size <= 0) return;
  c.save(); c.translate(x, y); c.rotate(angle); c.scale(size / 40, size / 40);
  c.shadowColor = 'rgba(0,0,0,.45)'; c.shadowBlur = ride === 'plane' ? 10 : 5; c.shadowOffsetY = ride === 'plane' ? 7 : 2;
  d(c, tint); c.restore();
}
