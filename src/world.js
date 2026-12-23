// Battlefield: deformable heightmap terrain (chunked), trench layout, destructible structures, ray marching.
import * as THREE from 'three';
import { G, ev } from './g.js';
import { clamp, lerp, sstep, rng, noise2, tri, r2 } from './util.js';
import { merge, M, grainTex } from './geo.js';

export const N = 321, HALF = 160, FRONT = 42, SUPPORT = 64, AIR = 130, DEPOT = 98;
export const S_BAG = 0, S_WOOD = 1, S_CONC = 2, S_BRICK = 3, S_WIRE = 4;
const HPS = [110, 60, 520, 150, 40];
export const sgn = t => t ? 1 : -1;
export const trenchZ = (t, x) => sgn(t) * (FRONT + 1.5 * tri(x / 24));
export const W = {};
const CH = 32, NC = 10, CELL = 8;
const key = (x, z) => ((x + HALF) / CELL | 0) * 64 + ((z + HALF) / CELL | 0);

export function H(x, z) {
  let fx = x + HALF, fz = z + HALF;
  fx = fx < 0 ? 0 : fx > N - 1.001 ? N - 1.001 : fx; fz = fz < 0 ? 0 : fz > N - 1.001 ? N - 1.001 : fz;
  const ix = fx | 0, iz = fz | 0, tx = fx - ix, tz = fz - iz, h = W.h, i = iz * N + ix;
  return (h[i] * (1 - tx) + h[i + 1] * tx) * (1 - tz) + (h[i + N] * (1 - tx) + h[i + N + 1] * tx) * tz;
}
function H0(x, z) { return W.h0[clamp(Math.round(z + HALF), 0, N - 1) * N + clamp(Math.round(x + HALF), 0, N - 1)]; }

function markDirty(x0, x1, z0, z1) {
  const a = clamp((x0 + HALF - 1) / CH | 0, 0, NC - 1), b = clamp((x1 + HALF + 1) / CH | 0, 0, NC - 1);
  const c = clamp((z0 + HALF - 1) / CH | 0, 0, NC - 1), d = clamp((z1 + HALF + 1) / CH | 0, 0, NC - 1);
  for (let j = c; j <= d; j++) for (let i = a; i <= b; i++) W.dirty.add(j * NC + i);
}
function carve(x0, z0, x1, z1, w, d0, d1) {
  const pad = w / 2 + 1.3, { h, h0, col } = W, dx = x1 - x0, dz = z1 - z0, L2 = dx * dx + dz * dz || 1;
  const ia = Math.max(0, Math.floor(Math.min(x0, x1) - pad + HALF)), ib = Math.min(N - 1, Math.ceil(Math.max(x0, x1) + pad + HALF));
  const ja = Math.max(0, Math.floor(Math.min(z0, z1) - pad + HALF)), jb = Math.min(N - 1, Math.ceil(Math.max(z0, z1) + pad + HALF));
  for (let j = ja; j <= jb; j++) for (let i = ia; i <= ib; i++) {
    const x = i - HALF, z = j - HALF, t = clamp(((x - x0) * dx + (z - z0) * dz) / L2, 0, 1);
    const d = Math.hypot(x - x0 - dx * t, z - z0 - dz * t), f = 1 - sstep(w / 2, w / 2 + 0.9, d);
    if (f <= 0) continue;
    const k = j * N + i, tg = h0[k] - lerp(d0, d1, t) * f;
    if (tg < h[k]) { h[k] = tg; const m = 1 - f * 0.3; col[k * 3] *= m; col[k * 3 + 1] *= m; col[k * 3 + 2] *= m; }
  }
}
function carveRect(xa, xb, za, zb, d) {
  const { h, h0 } = W;
  for (let j = Math.floor(za - 2 + HALF); j <= Math.ceil(zb + 2 + HALF); j++) for (let i = Math.floor(xa - 2 + HALF); i <= Math.ceil(xb + 2 + HALF); i++) {
    const x = i - HALF, z = j - HALF, dd = Math.hypot(Math.max(xa - x, 0, x - xb), Math.max(za - z, 0, z - zb)), f = 1 - sstep(0, 0.9, dd);
    if (f <= 0) continue; const k = j * N + i; h[k] = Math.min(h[k], h0[k] - d * f);
  }
}
function addS(type, x, y, z, hx, hy, hz, o = {}) {
  const s = { id: W.structs.length, type, x, y, z, hx, hy, hz, hp: o.hp || HPS[type], alive: true, deck: !!o.deck, sup: o.sup || null, col: !!o.col, inst: -1, stamp: 0 };
  W.structs.push(s);
  for (let cx = (x - hx + HALF) / CELL | 0; cx <= ((x + hx + HALF) / CELL | 0); cx++) for (let cz = (z - hz + HALF) / CELL | 0; cz <= ((z + hz + HALF) / CELL | 0); cz++) {
    const k = cx * 64 + cz; let a = W.grid.get(k); if (!a) W.grid.set(k, a = []); a.push(s);
  }
  return s;
}

export function crater(x, z, r, d, silent) {
  const R2 = r * 1.6, { h, h0, col } = W;
  const ia = Math.max(1, Math.floor(x - R2 + HALF)), ib = Math.min(N - 2, Math.ceil(x + R2 + HALF));
  const ja = Math.max(1, Math.floor(z - R2 + HALF)), jb = Math.min(N - 2, Math.ceil(z + R2 + HALF));
  for (let j = ja; j <= jb; j++) for (let i = ia; i <= ib; i++) {
    const ds = Math.hypot(i - HALF - x, j - HALF - z), k = j * N + i; let dh = 0, sc = 0;
    if (ds < r) { const f = 1 - (ds / r) * (ds / r); dh = -d * f * f; sc = 0.35 + 0.5 * f; }
    else if (ds < R2) { const u = (ds - r) / (R2 - r); dh = d * 0.22 * Math.sin(u * Math.PI); sc = 0.3 * (1 - u); }
    else continue;
    h[k] = Math.max(h0[k] - 4.5, h[k] + dh);
    col[k * 3] = lerp(col[k * 3], 0.13, sc); col[k * 3 + 1] = lerp(col[k * 3 + 1], 0.105, sc); col[k * 3 + 2] = lerp(col[k * 3 + 2], 0.08, sc);
  }
  for (let j = ja; j <= jb; j++) for (let i = ia; i <= ib; i++) {   // slumping: walls near the blast sag
    if (Math.hypot(i - HALF - x, j - HALF - z) > R2) continue; const k = j * N + i;
    h[k] = lerp(h[k], (h[k - 1] + h[k + 1] + h[k - N] + h[k + N]) * 0.25, 0.35);
  }
  markDirty(x - R2, x + R2, z - R2, z + R2);
  if (!silent) W.craters.push([x, z, r, d]);
}
export function collapse(x, z, r, silent) {
  const h = W.h;
  const ia = Math.max(1, Math.floor(x - r + HALF)), ib = Math.min(N - 2, Math.ceil(x + r + HALF));
  const ja = Math.max(1, Math.floor(z - r + HALF)), jb = Math.min(N - 2, Math.ceil(z + r + HALF));
  for (let p = 0; p < 3; p++) for (let j = ja; j <= jb; j++) for (let i = ia; i <= ib; i++) {
    if (Math.hypot(i - HALF - x, j - HALF - z) > r) continue; const k = j * N + i;
    h[k] = lerp(h[k], (h[k - 1] + h[k + 1] + h[k - N] + h[k + N]) * 0.25, 0.6);
  }
  markDirty(x - r, x + r, z - r, z + r);
  if (!silent) W.craters.push([x, z, r, -1]);
}
export function applyLog(list) { for (const c of list) c[3] < 0 ? collapse(c[0], c[1], c[2]) : crater(c[0], c[1], c[2], c[3]); }
export function stain(x, z) {
  const i = clamp(Math.round(x + HALF), 0, N - 1), j = clamp(Math.round(z + HALF), 0, N - 1), k = (j * N + i) * 3, c = W.col;
  c[k] = lerp(c[k], 0.17, 0.4); c[k + 1] = lerp(c[k + 1], 0.035, 0.4); c[k + 2] = lerp(c[k + 2], 0.03, 0.4);
  markDirty(x, x, z, z);
}

export function gen(seed) {
  const R = rng(seed);
  Object.assign(W, { seed, h: new Float32Array(N * N), h0: new Float32Array(N * N), col: new Float32Array(N * N * 3), structs: [], grid: new Map(), craters: [], slots: [[], []], mgPos: [[], []], bunkers: [[], []], commX: [-96, -32, 32, 96], dirty: new Set(), stamp: 0, depot: [[], []], air: [[], []], meshes: null });
  const { h, h0, col } = W;
  for (let iz = 0; iz < N; iz++) for (let ix = 0; ix < N; ix++) {
    const x = ix - HALF, z = iz - HALF, i = iz * N + ix, az = Math.abs(z);
    let v = (noise2(x * .03, z * .03, seed) - .5) * .9 + (noise2(x * .12, z * .12, seed + 7) - .5) * .22; v *= 1 - sstep(104, 116, az) * .95;
    h[i] = h0[i] = v;
    const n = noise2(x * .2, z * .2, seed + 3), n2 = noise2(x * .05, z * .05, seed + 9);
    let r = .25 + .09 * n, g = .195 + .07 * n, b = .13 + .045 * n; const gr = sstep(58, 96, az) * sstep(.3, .7, n2 + .15);
    r = lerp(r, .2 + .05 * n, gr); g = lerp(g, .25 + .06 * n, gr); b = lerp(b, .11, gr);
    if (Math.abs(az - AIR) < 5 && Math.abs(x) < 140) { r = .31 + .05 * n; g = .27 + .04 * n; b = .2; }
    col[i * 3] = r; col[i * 3 + 1] = g; col[i * 3 + 2] = b;
  }
  for (let k = 0; k < 70; k++) crater((R() * 2 - 1) * 135, (R() * 2 - 1) * 24, 2 + R() * 3.2, .5 + R() * .9, true);
  for (let t = 0; t < 2; t++) {
    const s = sgn(t);
    for (let x = -124; x < 124; x += 2) carve(x, trenchZ(t, x), x + 2, trenchZ(t, x + 2), 2.6, 1.2, 1.2);
    carve(-124, s * SUPPORT, 124, s * SUPPORT, 2.6, 1.3, 1.3);
    for (const cx of W.commX) { const zf = trenchZ(t, cx), zm = (zf + s * SUPPORT) / 2; carve(cx, zf, cx + 3, zm, 2.2, 1.2, 1.25); carve(cx + 3, zm, cx, s * SUPPORT, 2.2, 1.25, 1.3); }
    for (const bx of [-60, 60]) {
      carveRect(bx - 6, bx + 6, Math.min(s * 72, s * 80), Math.max(s * 72, s * 80), 3.6);
      carve(bx, s * 72.5, bx, s * 65.4, 3, 3.6, 1.3);
      const roof = [addS(S_CONC, bx - 3.3, .25, s * 76, 3.3, .25, 4.9, { deck: 1, hp: 650 }), addS(S_CONC, bx + 3.3, .25, s * 76, 3.3, .25, 4.9, { deck: 1, hp: 650 })];
      for (const px of [-3, 3]) for (const pz of [74, 78]) addS(S_WOOD, bx + px, -1.75, s * pz, .16, 1.75, .16, { hp: 70, sup: [roof[px < 0 ? 0 : 1].id] });
      W.bunkers[t].push({ x: bx, z: s * 76 });
    }
    const mgx = (t ? [-60, -12, 36, 84] : [-84, -36, 12, 60]);
    for (const mx of mgx) {
      const mz = trenchZ(t, mx) - s * 2.3;
      W.mgPos[t].push({ x: mx, y: H(mx, mz) + .5, z: mz });
      for (const o of [-1.5, 1.5]) addS(S_BAG, mx + o, H(mx + o, mz) + .3, mz, .5, .3, .6);
    }
    for (let k = 0; k < 100; k++) {
      const x = -118.8 + k * 2.4, z = trenchZ(t, x); W.slots[t].push({ x, z, user: -1 });
      const bx = x + 1.2, bz = trenchZ(t, bx) - s * 2.35;
      if (R() < .82 && !mgx.some(m => Math.abs(m - bx) < 2.3)) addS(S_BAG, bx, H(bx, bz) + .18, bz, .75, .18, .4);
      if (k % 3 === 0) addS(S_WOOD, x + .6, H0(x, z) - .5, z + s * 1.4, .1, .7, .1, { col: 1 });
    }
    for (const row of [26, 31]) for (let x = -120; x < 120; x += 5) if (R() < .8) { const wz = s * (row + R() * 1.5); addS(S_WIRE, x + 2.5, H(x + 2.5, wz) + .5, wz, 2.5, .5, .6); }
    for (const bx of [-48, 0, 48]) addS(S_WOOD, bx, H0(bx, trenchZ(t, bx)) + .1, trenchZ(t, bx), 1.7, .1, 2.6, { deck: 1, hp: 90 });
    for (const bx of [-20, 20]) addS(S_WOOD, bx, H0(bx, s * SUPPORT) + .1, s * SUPPORT, 1.9, .1, 2.6, { deck: 1, hp: 90 });
    // command post
    const cz = s * 70.5, gy = H(0, cz);
    addS(S_CONC, 0, gy + 1.1, cz - s * 2.5, 2.8, 1.1, .3); addS(S_CONC, -2.5, gy + 1.1, cz, .3, 1.1, 2.2); addS(S_CONC, 2.5, gy + 1.1, cz, .3, 1.1, 2.2);
    addS(S_CONC, 0, gy + 2.4, cz, 2.9, .2, 2.9, { deck: 1 });
    // hangar
    const hx = -108, hz = s * 142;
    addS(S_WOOD, hx, 2, hz + s * 4, 6, 2, .2, { hp: 160 }); addS(S_WOOD, hx - 6, 2, hz, .2, 2, 4, { hp: 160 }); addS(S_WOOD, hx + 6, 2, hz, .2, 2, 4, { hp: 160 }); addS(S_WOOD, hx, 4.15, hz, 6.3, .15, 4.3, { hp: 160 });
    W.depot[t] = [{ x: -30, z: s * DEPOT }, { x: 30, z: s * DEPOT }];
    W.air[t] = [{ x: -92, z: s * AIR }, { x: -74, z: s * AIR }];
  }
  for (let k = 0; k < 26; k++) { const x = (R() * 2 - 1) * 120, z = (R() * 2 - 1) * 21; R() < .5 ? addS(S_WOOD, x, H(x, z) + .55, z, 1.5, .55, .3) : addS(S_WOOD, x, H(x, z) + .55, z, .3, .55, 1.5); }
  const ruin = (cx, cz, w, d, rows) => {
    const gy = H(cx, cz);
    for (let r = 0; r < rows; r++) {
      const p = [.85, .6, .35][r];
      for (let x = -w / 2 + 1; x < w / 2; x += 2) for (const zz of [-d / 2, d / 2]) if (R() < p) addS(S_BRICK, cx + x, gy + .7 + r * 1.4, cz + zz, 1, .7, .25);
      for (let z = -d / 2 + 1; z < d / 2; z += 2) for (const xx of [-w / 2, w / 2]) if (R() < p) addS(S_BRICK, cx + xx, gy + .7 + r * 1.4, cz + z, .25, .7, 1);
    }
  };
  ruin(-78, 4, 10, 8, 2); ruin(70, -8, 12, 10, 3); ruin(-10, -12, 8, 6, 2);
  W.craters = []; W.dirty.clear();
}

const PR = { g: 0, blocked: false, wire: false };
// Ground height / obstruction for a body standing at (x,z) with feet at y.
export function probe(x, z, y) {
  let g = H(x, z); PR.blocked = false; PR.wire = false;
  const a = W.grid.get(key(x, z));
  if (a) for (let i = 0; i < a.length; i++) {
    const s = a[i]; if (!s.alive) continue;
    if (x < s.x - s.hx - .25 || x > s.x + s.hx + .25 || z < s.z - s.hz - .25 || z > s.z + s.hz + .25) continue;
    if (s.type === S_WIRE) { if (y < s.y + s.hy) PR.wire = true; continue; }
    const top = s.y + s.hy;
    if (top <= y + .8) { if (top > g) g = top; } else if (s.y - s.hy < y + 1) PR.blocked = true;
  }
  PR.g = g; return PR;
}
export function killStruct(s) {
  if (!s.alive) return; s.alive = false;
  if (W.meshes && s.inst >= 0) { const m = W.meshes[s.type]; m.setMatrixAt(s.inst, ZERO); m.instanceMatrix.needsUpdate = true; }
}
// Host-side structure damage with cascades (roof supports, trench revetments).
export function damageStruct(s, dmg) {
  if (!s.alive) return; s.hp -= dmg; if (s.hp > 0) return;
  killStruct(s); ev({ e: 'sd', id: s.id, p: [r2(s.x), r2(s.y), r2(s.z)], k: s.type });
  if (s.sup) for (const id of s.sup) damageStruct(W.structs[id], 260);
  if (s.col) { collapse(r2(s.x), r2(s.z), 2.4); ev({ e: 'col', p: [r2(s.x), r2(s.z), 2.4] }); }
}
export function structsIn(x, z, r, cb) {
  const st = ++W.stamp;
  for (let cx = (x - r + HALF) / CELL | 0; cx <= ((x + r + HALF) / CELL | 0); cx++) for (let cz = (z - r + HALF) / CELL | 0; cz <= ((z + r + HALF) / CELL | 0); cz++) {
    const a = W.grid.get(cx * 64 + cz); if (!a) continue;
    for (const s of a) if (s.alive && s.stamp !== st) { s.stamp = st; cb(s); }
  }
}
export const HIT = { t: 0, kind: 0, ref: null };
// March a ray through terrain + structures. kind: 0 none, 1 ground, 2 structure.
export function march(ox, oy, oz, dx, dy, dz, max) {
  const st = .4; let pk = -1, arr = null;
  for (let t = .3; t < max; t += st) {
    const x = ox + dx * t, y = oy + dy * t, z = oz + dz * t;
    if (x < -HALF || x > HALF || z < -HALF || z > HALF) { if (y < -.5) { HIT.t = t; HIT.kind = 1; HIT.ref = null; return HIT; } if (y > 260) break; continue; }
    const g = H(x, z);
    if (y < g) { HIT.t = t - st * .5; HIT.kind = 1; HIT.ref = null; return HIT; }
    if (y < g + 8) {
      const k = key(x, z); if (k !== pk) { pk = k; arr = W.grid.get(k); }
      if (arr) for (let i = 0; i < arr.length; i++) {
        const s = arr[i];
        if (s.alive && s.type !== S_WIRE && x > s.x - s.hx && x < s.x + s.hx && y > s.y - s.hy && y < s.y + s.hy && z > s.z - s.hz && z < s.z + s.hz) { HIT.t = t; HIT.kind = 2; HIT.ref = s; return HIT; }
      }
    }
  }
  HIT.t = max; HIT.kind = 0; HIT.ref = null; return HIT;
}
export function los(ax, ay, az, bx, by, bz) {
  const dx = bx - ax, dy = by - ay, dz = bz - az, d = Math.hypot(dx, dy, dz);
  if (d < 1) return true;
  return march(ax, ay, az, dx / d, dy / d, dz / d, d - .6).kind === 0;
}
export function routeAlong(t, x0, x1) {
  const r = [], dir = Math.sign(x1 - x0) || 1;
  for (let x = x0 + dir * 3; (x1 - x) * dir > 0; x += dir * 3) r.push([x, trenchZ(t, x)]);
  r.push([x1, trenchZ(t, x1)]); return r;
}
export function routeFront(t, bi, tx) {
  const s = sgn(t), b = W.bunkers[t][bi], r = [[b.x, s * 73.5], [b.x, s * SUPPORT]];
  let cx = W.commX[0], best = 1e9;
  for (const c of W.commX) { const v = Math.abs(c - tx) + Math.abs(c - b.x) * .6; if (v < best) { best = v; cx = c; } }
  const zf = trenchZ(t, cx);
  r.push([cx, s * SUPPORT], [cx + 3, (zf + s * SUPPORT) / 2], [cx, zf]);
  return r.concat(routeAlong(t, cx, tx));
}

// ---------- rendering ----------
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
export function build(scene) {
  const step = G.q.tStep, n = CH / step + 1;
  const idx = []; for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) { const a = j * n + i; idx.push(a, a + n, a + 1, a + 1, a + n, a + n + 1); }
  const mud = grainTex(256, .62, 1, 60);
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, map: mud, bumpMap: mud, bumpScale: .6, roughness: .82, metalness: .02 });
  W.chunks = [];
  for (let cj = 0; cj < NC; cj++) for (let ci = 0; ci < NC; ci++) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * n * 3), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(n * n * 3), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * n * 3), 3));
    const uv = new Float32Array(n * n * 2);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { uv[(j * n + i) * 2] = (ci * CH + i * step) / 7; uv[(j * n + i) * 2 + 1] = (cj * CH + j * step) / 7; }
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setIndex(idx);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(ci * CH - HALF + CH / 2, 0, cj * CH - HALF + CH / 2), CH * .75 + 6);
    const m = new THREE.Mesh(g, mat); m.receiveShadow = true; m.castShadow = false; scene.add(m);
    W.chunks.push({ ci, cj, g, n, step }); fillChunk(W.chunks[W.chunks.length - 1]);
  }
  const skirt = new THREE.Mesh(new THREE.PlaneGeometry(3000, 3000), new THREE.MeshStandardMaterial({ color: 0x3a3022, roughness: 1 }));
  skirt.rotation.x = -Math.PI / 2; skirt.position.y = -.75; scene.add(skirt);
  const water = new THREE.Mesh(new THREE.PlaneGeometry(320, 70), new THREE.MeshStandardMaterial({ color: 0x241f19, roughness: .12, metalness: .35, transparent: true, opacity: .88 }));
  water.rotation.x = -Math.PI / 2; water.position.y = -1.85; scene.add(water);
  // structures
  const box = new THREE.BoxGeometry(2, 2, 2);
  const bagT = grainTex(64, .7, 1, 0, 2), woodT = grainTex(64, .6, 1, 0, 5), conT = grainTex(128, .75, 1, 30), brT = grainTex(64, .65, 1, 0, 3);
  const mats = [
    new THREE.MeshStandardMaterial({ color: 0x86765a, map: bagT, roughness: .95 }), new THREE.MeshStandardMaterial({ color: 0x5b4630, map: woodT, roughness: .9 }),
    new THREE.MeshStandardMaterial({ color: 0x7c7a73, map: conT, roughness: .85 }), new THREE.MeshStandardMaterial({ color: 0x6d4034, map: brT, roughness: .9 }),
    new THREE.MeshStandardMaterial({ color: 0x2a2520, roughness: .6, metalness: .6 })];
  const bx = (w, h, d) => new THREE.BoxGeometry(w, h, d), wp = [];
  for (const x of [-2.3, 0, 2.3]) wp.push([bx(.07, 1.1, .07), M(x, 0, 0, 0, 0, x * .05)], [bx(.05, .9, .05), M(x + .1, -.05, .45, .5, 0, 0)], [bx(.05, .9, .05), M(x - .1, -.05, -.45, -.5, 0, 0)]);
  for (let i = 0; i < 9; i++) wp.push([bx(5, .025, .025), M(0, -.4 + (i % 3) * .4, -.5 + ((i / 3) | 0) * .5, 0, (i % 2 ? .04 : -.04), (i % 3 - 1) * .05)]);
  for (let i = 0; i < 5; i++) wp.push([bx(.025, .025, 1.3), M(-2 + i, .1 + (i % 2) * .3, 0, (i % 2 ? .5 : -.5), 0, 0)]);
  const wireG = merge(wp);
  const cnt = [0, 0, 0, 0, 0]; for (const s of W.structs) cnt[s.type]++;
  W.meshes = cnt.map((c, t) => { const m = new THREE.InstancedMesh(t === S_WIRE ? wireG : box, mats[t], Math.max(1, c)); m.castShadow = t !== S_WIRE; m.receiveShadow = true; m.count = 0; scene.add(m); return m; });
  const mm = new THREE.Matrix4();
  for (const s of W.structs) {
    const m = W.meshes[s.type]; s.inst = m.count++;
    s.type === S_WIRE ? mm.makeTranslation(s.x, s.y, s.z) : mm.makeScale(s.hx, s.hy, s.hz).setPosition(s.x, s.y, s.z);
    m.setMatrixAt(s.inst, s.alive ? mm : ZERO);
  }
  for (const m of W.meshes) { m.instanceMatrix.needsUpdate = true; m.computeBoundingSphere(); m.frustumCulled = false; }
}
function fillChunk(c) {
  const { ci, cj, g, n, step } = c, P = g.attributes.position.array, Nn = g.attributes.normal.array, C = g.attributes.color.array, h = W.h, col = W.col;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const ix = ci * CH + i * step, iz = cj * CH + j * step, k = iz * N + ix, o = (j * n + i) * 3;
    P[o] = ix - HALF; P[o + 1] = h[k]; P[o + 2] = iz - HALF;
    const nx = h[ix > 0 ? k - 1 : k] - h[ix < N - 1 ? k + 1 : k], nz = h[iz > 0 ? k - N : k] - h[iz < N - 1 ? k + N : k], l = 1 / Math.hypot(nx, 2, nz);
    Nn[o] = nx * l; Nn[o + 1] = 2 * l; Nn[o + 2] = nz * l;
    C[o] = col[k * 3]; C[o + 1] = col[k * 3 + 1]; C[o + 2] = col[k * 3 + 2];
  }
  g.attributes.position.needsUpdate = g.attributes.normal.needsUpdate = g.attributes.color.needsUpdate = true;
}
export function updateMeshes() {
  if (!W.chunks) return; let n = 0;
  for (const k of W.dirty) { fillChunk(W.chunks[k]); W.dirty.delete(k); if (++n >= 6) break; }
}
