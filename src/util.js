export const PI = Math.PI, TAU = Math.PI * 2;
export const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
export const lerp = (a, b, t) => a + (b - a) * t;
export const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export function rng(seed) {
  let a = seed >>> 0;
  return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
export const angd = (a, b) => { let d = (b - a) % TAU; if (d > PI) d -= TAU; if (d < -PI) d += TAU; return d; };
export const gauss = () => (Math.random() + Math.random() + Math.random() + Math.random() - 2) * 1.732;
export const rnd = (a, b) => a + Math.random() * (b - a);
export const r2 = v => Math.round(v * 100) / 100;
export const tri = u => 4 * Math.abs(u - Math.floor(u + 0.5)) - 1;
function hsh(x, y, s) { let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(s, 1442695041) | 0; n = Math.imul(n ^ n >>> 13, 1274126177); return ((n ^ n >>> 16) >>> 0) / 4294967296; }
export function noise2(x, y, s = 0) {
  const xi = Math.floor(x), yi = Math.floor(y), tx = x - xi, ty = y - yi, u = tx * tx * (3 - 2 * tx), v = ty * ty * (3 - 2 * ty);
  return lerp(lerp(hsh(xi, yi, s), hsh(xi + 1, yi, s), u), lerp(hsh(xi, yi + 1, s), hsh(xi + 1, yi + 1, s), u), v);
}
export const dist2 = (ax, az, bx, bz) => (ax - bx) * (ax - bx) + (az - bz) * (az - bz);
