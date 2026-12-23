// Authoritative battle simulation: rules, damage, ballistics, artillery, gas, commanders.
import { G, S, ev } from './g.js';
import { PI, clamp, gauss, rnd, r2 } from './util.js';
import { W, H, gen, probe, crater, march, los, damageStruct, structsIn, trenchZ, sgn, routeFront, routeAlong } from './world.js';
import { mkSoldier, grid, EYE } from './soldiers.js';
import * as V from './vehicles.js';
import * as AI from './ai.js';

export const CALLS = ['OVER THE TOP!', 'GAS! GAS! GAS!', 'ENEMY CHARGE!', 'INCOMING ARTILLERY!', 'ENEMY AIRCRAFT!', 'TANK APPROACHING!', 'DEFEND THE TRENCH!', 'PREPARE TO ADVANCE!'];
const DMG = [72, 36, 42, 38, 40], RESPAWN = 6;
const later = (d, f) => S.timers.push({ t: S.time + d, f });

export function newMatch(seed) {
  gen(seed);
  Object.assign(S, { soldiers: [], proj: [], gas: [], pend: [], timers: [], time: 0, over: false, winner: -1, hist: [], histT: 0, artT: 3, gasT: rnd(70, 110), gasState: 0, gasGo: 0, slowT: 0, callCd: {}, count: [{ n: 100, res: 900 }, { n: 100, res: 900 }] });
  for (let id = 0; id < 200; id++) {
    const s = mkSoldier(id), sl = W.slots[s.team][id % 100]; s.slot = id % 100; sl.user = id;
    s.x = sl.x; s.z = sl.z; s.y = H(s.x, s.z); s.ai.state = 1; S.soldiers.push(s);
  }
  V.create();
  for (let t = 0; t < 2; t++) {
    for (let k = 0; k < 4; k++) V.enter(S.soldiers[t * 100 + k * 9 + 3], S.mgs[t * 4 + k]);
    for (let k = 0; k < 2; k++) { V.enter(S.soldiers[t * 100 + 90 + k], S.tanks[t * 2 + k]); V.enter(S.soldiers[t * 100 + 94 + k], S.planes[t * 2 + k]); }
  }
  S.cmd = [{ next: rnd(20, 30), phase: 0 }, { next: rnd(42, 58), phase: 0 }];
}
// Hand a soldier slot to a human (local ctrl=1 or remote ctrl=2).
export function claimHuman(team, ctrl, pidx) {
  for (let k = 0; k < 100; k++) {
    const s = S.soldiers[team * 100 + (48 + k * 7) % 100];
    if (s.ctrl !== 0 || s.veh || s.lives <= 0) continue;
    s.ctrl = ctrl; s.pidx = pidx; s.ai.target = null;
    // keep one tank and one plane free for humans: evict AI crew from the odd-numbered vehicles
    for (const v of [S.tanks[team * 2 + 1], S.planes[team * 2 + 1]]) { if (v.user && v.user.ctrl === 0 && (v.kind === 'tank' || v.onG)) V.leave(v.user); v.holdT = S.time + 90; }
    return s;
  }
  return null;
}
export function releaseHuman(s) { s.ctrl = 0; s.pidx = -1; if (s.veh && s.veh.kind !== 'mg') s.ai.state = 5; else if (!s.veh) { const sl = W.slots[s.team][s.slot]; s.ai.state = 0; s.ai.route = [[s.x, trenchZ(s.team, s.x)], [sl.x, sl.z]]; s.ai.ri = 0; } }

export function gasAt(x, y, z) {
  for (const c of S.gas) { const dx = x - c.x, dz = z - c.z; if (dx * dx + dz * dz < c.r * c.r && y < H(c.x, c.z) + 7) return true; }
  return false;
}

// Shared soldier locomotion (host AI, local players, predicted clients).
export function moveSoldier(s, wx, wz, sp, dt) {
  let moved = 0, g;
  if (sp > 0) {
    let nx = clamp(s.x + wx * sp * dt, -158, 158), nz = clamp(s.z + wz * sp * dt, -158, 158), p = probe(nx, nz, s.y);
    if (p.blocked) { p = probe(nx, s.z, s.y); if (!p.blocked) nz = s.z; else { p = probe(s.x, nz, s.y); if (!p.blocked) nx = s.x; else { nx = s.x; nz = s.z; p = probe(nx, nz, s.y); } } }
    const dh = p.g - s.y, st = Math.hypot(nx - s.x, nz - s.z); let f = 1;
    if (p.wire) { f = .22; s.wireT = .3; }
    if (st > 1e-5 && dh > .02 && dh / st > 1.1) f *= .34;
    if (f < 1) { nx = s.x + (nx - s.x) * f; nz = s.z + (nz - s.z) * f; p = probe(nx, nz, s.y); }
    moved = Math.hypot(nx - s.x, nz - s.z) / dt; s.x = nx; s.z = nz; g = p.g;
  } else g = probe(s.x, s.z, s.y).g;
  if (s.y > g + .03 || s.vy > 0) { s.vy -= 12 * dt; s.y += s.vy * dt; if (s.y <= g) { s.y = g; s.vy = 0; s.onG = true; } else s.onG = false; }
  else { s.y = g; s.vy = 0; s.onG = true; }
  s.spd += (moved - s.spd) * Math.min(1, dt * 10);
}

export function damageSoldier(s, dmg, by, ix, iy, iz, cause) {
  if (!s.alive || S.over) return false;
  s.hp -= dmg; if (cause !== 'gas' && cause !== 'wire') s.hurtT = .4;
  if (s.hp > 0) return false;
  s.hp = 0; s.alive = false; s.lives--; s.deadT = 0;
  if (s.veh) V.leave(s, true);
  s.hidden = false; s.dvx = ix; s.dvy = iy; s.dvz = iz;
  const m = Math.hypot(ix, iy, iz); s.spinV = m > 4.5 ? rnd(-7, 7) : 0; s.spin = 0;
  s.fall = (ix * Math.sin(s.yaw) + iz * Math.cos(s.yaw)) > 0 ? 1 : -1;
  s.rag = [r2(rnd(-1, 1)), r2(rnd(-1, 1)), r2(rnd(-1, 1)), r2(rnd(-1, 1))];
  if (by >= 0 && S.soldiers[by] && S.soldiers[by].team !== s.team) S.soldiers[by].kills++;
  ev({ e: 'd', id: s.id, by, imp: [r2(ix), r2(iy), r2(iz)], f: s.fall, g: s.rag, l: s.lives, c: cause });
  return true;
}
function respawn(s) {
  const t = s.team, sl = W.slots[t][s.slot], bi = sl.x < 0 ? 0 : 1, b = W.bunkers[t][bi], c = [r2(s.x), r2(s.z), r2(s.yaw)];
  s.x = b.x + rnd(-4.5, 4.5); s.z = b.z + rnd(-3, 3); s.y = H(s.x, s.z); s.hp = 100; s.alive = true; s.deadT = 0; s.crouch = 0; s.mask = false; s.gren = 2; s.weapon = 0;
  s.dvx = s.dvy = s.dvz = s.spin = s.spinV = s.vy = 0; s.yaw = t ? PI : 0; s.pitch = 0; s.inGas = false;
  const a = s.ai; a.target = null; a.maskT = 0; a.maskWant = false; if (S.gasState) { a.maskWant = true; a.maskT = rnd(.5, 2.5); }
  if (s.ctrl === 0) { a.state = 0; a.route = routeFront(t, bi, sl.x); a.ri = 0; }
  ev({ e: 'r', id: s.id, p: [r2(s.x), r2(s.y), r2(s.z)], c });
}

const VH = { t: 0, kind: 0, ref: null };
// Ray vs enemy tanks (kind 4) and planes (kind 5).
export function rayVeh(ox, oy, oz, dx, dy, dz, tmax, team) {
  VH.t = tmax; VH.kind = 0; VH.ref = null;
  for (const k of S.tanks) {
    if (!k.alive || k.team === team) continue;
    const cx = k.x - ox, cy = k.y + 1.3 - oy, cz = k.z - oz, tt = cx * dx + cy * dy + cz * dz; if (tt < 0 || tt - 2 > VH.t) continue;
    const px = cx - dx * tt, py = cy - dy * tt, pz = cz - dz * tt; if (px * px + py * py * 2.5 + pz * pz < 7) { VH.t = Math.max(.3, tt - 1.8); VH.kind = 4; VH.ref = k; }
  }
  for (const p of S.planes) {
    if (!p.alive || p.team === team) continue;
    const cx = p.x - ox, cy = p.y - oy, cz = p.z - oz, tt = cx * dx + cy * dy + cz * dz; if (tt < 0 || tt > VH.t) continue;
    const px = cx - dx * tt, py = cy - dy * tt, pz = cz - dz * tt; if (px * px + py * py + pz * pz < 5.5) { VH.t = tt; VH.kind = 5; VH.ref = p; }
  }
  return VH;
}
// w: 0 rifle, 1 pistol, 2 MG, 3 aircraft MG, 4 tank MG. hist = rewound positions for lag compensation.
export function fireShot(s, w, ox, oy, oz, dx, dy, dz, hist) {
  const hit = march(ox, oy, oz, dx, dy, dz, w === 1 ? 90 : 420); let t = hit.t, kind = hit.kind, ref = hit.ref, victim = null, head = false;
  const vh = rayVeh(ox, oy, oz, dx, dy, dz, t, s.team); if (vh.ref) { t = vh.t; kind = vh.kind; ref = vh.ref; }
  const den = dx * dx + dz * dz, et = (1 - s.team) * 100;
  if (den > 1e-6) for (let i = et; i < et + 100; i++) {
    const e = S.soldiers[i]; if (!e.alive || e.hidden) continue;
    let ex = e.x, ey = e.y, ez = e.z, cr = e.crouch;
    if (hist) { ex = hist[i * 4]; ey = hist[i * 4 + 1]; ez = hist[i * 4 + 2]; cr = hist[i * 4 + 3]; }
    const tt = ((ex - ox) * dx + (ez - oz) * dz) / den; if (tt < .2 || tt > t) continue;
    const px = ox + dx * tt - ex, pz = oz + dz * tt - ez; if (px * px + pz * pz > .135) continue;
    const hh = cr ? 1.2 : 1.78, py = oy + dy * tt; if (py < ey || py > ey + hh) continue;
    t = tt; victim = e; head = py > ey + hh - .4;
  }
  const hx = ox + dx * t, hy = oy + dy * t, hz = oz + dz * t;
  if (victim) { kind = 3; damageSoldier(victim, DMG[w] * (head ? 2.2 : 1), s.id, dx * 1.6, .6, dz * 1.6, 'b'); }
  else if (kind === 2) damageStruct(ref, w === 0 ? 1.6 : 1.1);
  else if (kind === 4) { const lx = (hx - ref.x) * Math.cos(ref.yaw) - (hz - ref.z) * Math.sin(ref.yaw), lz = (hx - ref.x) * Math.sin(ref.yaw) + (hz - ref.z) * Math.cos(ref.yaw); V.damageTank(ref, w === 0 ? 3 : 2, lx, lz, s.id); }
  else if (kind === 5) V.damagePlane(ref, w === 3 ? 13 : w === 2 ? 6 : 5, s.id);
  if (s.veh && s.veh.kind === 'mg') s.veh.kick = 1;
  s.aimT = 1.5;
  ev({ e: 's', w, i: s.id, o: [r2(ox), r2(oy), r2(oz)], h: [r2(hx), r2(hy), r2(hz)], k: kind });
  return victim;
}
export function melee(s) {
  let best = null, bd = 9; const fx = Math.sin(s.yaw), fz = Math.cos(s.yaw);
  grid.near(s.x, s.z, 2.4, e => { if (e.team === s.team || !e.alive) return; const dx = e.x - s.x, dz = e.z - s.z, d = dx * dx + dz * dz; if (d < bd && (dx * fx + dz * fz > .1 || d < .5) && Math.abs(e.y - s.y) < 1.6) { bd = d; best = e; } });
  s.swT = .45;
  if (best) damageSoldier(best, 125, s.id, fx * 2, 1, fz * 2, 'm');
  ev({ e: 'm', id: s.id, hit: best ? 1 : 0, p: [r2(s.x), r2(s.y + 1.2), r2(s.z)] });
  return best;
}
export function addProj(k, x, y, z, vx, vy, vz, fuse, team, by) {
  S.proj.push({ k, x, y, z, vx, vy, vz, fuse, team, by });
  ev({ e: 'p', k, p: [r2(x), r2(y), r2(z)], v: [r2(vx), r2(vy), r2(vz)], f: fuse });
}
export function throwGrenade(s, ox, oy, oz, vx, vy, vz) { if (s.gren <= 0) return; s.gren--; addProj(1, ox, oy, oz, vx, vy, vz, 3.2, s.team, s.id); }
// Integrate projectiles; on clients (auth=false) they are visual only.
export function stepProj(dt, auth) {
  for (let i = S.proj.length - 1; i >= 0; i--) {
    const p = S.proj[i]; p.vy -= 9.8 * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; p.fuse -= dt;
    const g = probe(p.x, p.z, p.y).g; let boom = false;
    if (p.k === 1) { if (p.y <= g + .08) { p.y = g + .08; if (p.vy < 0) p.vy = -p.vy * .35; p.vx *= .6; p.vz *= .6; } boom = p.fuse <= 0; }
    else boom = p.y <= g || p.fuse < -20;
    if (boom || (!auth && p.fuse < -1 && p.k === 1)) { S.proj.splice(i, 1); if (auth) explode(p.x, Math.max(p.y, g) + .1, p.z, p.k === 1 ? 3 : 8, p.team, p.by, p.k); }
  }
}
// kind: 0 artillery, 1 grenade, 2 bomb, 3 tank shell, 4 vehicle wreck
export function explode(x, y, z, pw, team, by, kind) {
  const R = 3 + pw * .9, gh = H(x, z); let cr = 0, cd = 0;
  x = r2(x); y = r2(y); z = r2(z);
  if (y < gh + .9 && Math.abs(x) < 158 && Math.abs(z) < 158) { cr = r2(R * .42); cd = r2(Math.min(1.9, pw * .2)); crater(x, z, cr, cd); }
  grid.near(x, z, R, s => {
    const d = Math.hypot(s.x - x, s.y + .9 - y, s.z - z); if (d >= R) return;
    let dm = 175 * Math.pow(1 - d / R, 1.3); if (!los(x, y + .7, z, s.x, s.y + 1, s.z)) dm *= .28; if (s.crouch) dm *= .75;
    const k = pw * 1.3 * (1 - d / R) / Math.max(d, .5);
    damageSoldier(s, dm, by, (s.x - x) * k, 2 + pw * .6 * (1 - d / R), (s.z - z) * k, 'x');
  });
  structsIn(x, z, R, s => { const d = Math.max(0, Math.hypot(s.x - x, s.y - y, s.z - z) - Math.max(s.hx, s.hz) * .5); if (d < R * .5) damageStruct(s, pw * 34 * (1 - d / (R * .5))); });
  for (const k of S.tanks) { const d = Math.hypot(k.x - x, k.z - z); if (k.alive && d < R * .7 && kind !== 4) { const c = Math.cos(k.yaw), sn = Math.sin(k.yaw); V.damageTank(k, pw * 30 * (1 - d / (R * .7)), (x - k.x) * c - (z - k.z) * sn, (x - k.x) * sn + (z - k.z) * c, by); } }
  for (const p of S.planes) { const d = Math.hypot(p.x - x, p.y - y, p.z - z); if (p.alive && d < R + 2 && kind !== 4) V.damagePlane(p, pw * 16 * (1 - d / (R + 2)), by); }
  for (const m of S.mgs) { const d = Math.hypot(m.x - x, m.z - z); if (m.alive && d < R * .8) V.damageMG(m, pw * 40 * (1 - d / (R * .8))); }
  ev({ e: 'x', p: [x, y, z], pw: r2(pw), cr, cd, k: kind });
}

function shouters(team) {
  const out = [], pool = [];
  for (let i = team * 100; i < team * 100 + 100; i++) { const s = S.soldiers[i]; if (s.alive && !s.hidden && s.ctrl === 0) pool.push(s); }
  if (!pool.length) return out;
  for (let i = team * 100; i < team * 100 + 100; i++) {
    const h = S.soldiers[i]; if (h.ctrl === 0) continue;
    let b = null, bd = 1e9; for (const s of pool) { const d = (s.x - h.x) ** 2 + (s.z - h.z) ** 2; if (d < bd) { bd = d; b = s; } } if (b) out.push(b);
  }
  for (let k = 0; k < 3; k++) out.push(pool[Math.random() * pool.length | 0]);
  return out;
}
export function callTeam(team, k, cd = 0) {
  const key = team + '_' + k; if (cd && S.callCd[key] > S.time) return; S.callCd[key] = S.time + cd;
  for (const s of shouters(team)) ev({ e: 'c', k, t: team, p: [r2(s.x), r2(s.y + 1.6), r2(s.z)] });
}
function incoming(x, z, delay, pw) {
  S.pend.push({ x, z, t: S.time + delay, pw }); ev({ e: 'in', p: [r2(x), r2(z)], dt: r2(delay) });
  grid.near(x, z, 13, s => { if (s.ctrl === 0 && Math.random() < .65) s.ai.duckT = delay + 1; });
  for (let t = 0; t < 2; t++) if (Math.abs(z - trenchZ(t, x)) < 9) callTeam(t, 3, 30);
}
function commander() {
  for (let t = 0; t < 2; t++) {
    const c = S.cmd[t];
    if (c.phase === 0 && S.time >= c.next) {
      c.phase = 1; c.go = S.time + 7; callTeam(t, 7);
      const cx = rnd(-70, 70);
      for (let k = 0; k < 12; k++) { const x = cx + rnd(-50, 50); later(rnd(.2, 5.5), () => incoming(x, trenchZ(1 - t, x) + gauss() * 4, 1.5, rnd(5, 7.5))); }
    } else if (c.phase === 1 && S.time >= c.go) {
      c.phase = 0; c.next = S.time + rnd(70, 115);
      callTeam(t, 0); for (const s of shouters(t)) ev({ e: 'w', p: [r2(s.x), r2(s.y + 1.6), r2(s.z)] });
      let n = 0;
      for (let i = t * 100; i < t * 100 + 100; i++) { const s = S.soldiers[i]; if (s.alive && s.ctrl === 0 && !s.veh && s.ai.state === 1 && n < 55 && Math.random() < .62) { AI.startCharge(s); n++; } }
      for (const k of S.tanks) if (k.team === t && k.alive) { k.ai.mode = 'advance'; k.ai.until = S.time + 110; }
      later(3, () => { callTeam(1 - t, 2); for (let i = (1 - t) * 100; i < (1 - t) * 100 + 100; i++) S.soldiers[i].ai.alert = 40; });
      later(5.5, () => callTeam(1 - t, 6));
    }
  }
}
function artillery(dt) {
  S.artT -= dt;
  if (S.artT <= 0) {
    S.artT = rnd(.5, 2.1) / Math.min(2.4, 1 + S.time / 420);
    const x = rnd(-130, 130), r = Math.random(); let z;
    if (r < .62) z = gauss() * 17; else if (r < .9) z = trenchZ(Math.random() < .5 ? 0 : 1, x) + gauss() * 5; else z = rnd(-95, 95);
    incoming(x, z, 1.7, rnd(5, 8));
  }
  for (let i = S.pend.length - 1; i >= 0; i--) { const p = S.pend[i]; if (S.time >= p.t) { S.pend.splice(i, 1); explode(p.x, probe(p.x, p.z, 200).g, p.z, p.pw, -1, -1, 0); } }
}
function gasStep(dt) {
  if (S.gasState === 0) {
    S.gasT -= dt; if (S.gasT > 0) return;
    S.gasState = 1; S.gasGo = S.time + 7; S.gasZ = (Math.random() < .5 ? -1 : 1) * rnd(28, 52); S.gasX = rnd(-70, 70);
    ev({ e: 'si' }); callTeam(0, 1); callTeam(1, 1); later(2.5, () => { callTeam(0, 1); callTeam(1, 1); });
    for (const s of S.soldiers) if (s.ctrl === 0 && Math.random() < .96) { s.ai.maskWant = true; s.ai.maskT = rnd(1, 6); }
  } else if (S.gasState === 1) {
    if (S.time < S.gasGo) return; S.gasState = 2;
    for (let k = 0; k < 10; k++) S.gas.push({ x: S.gasX + rnd(-45, 45), z: S.gasZ + rnd(-8, 8), r: rnd(9, 14), life: rnd(38, 55), vx: rnd(-.3, .3), vz: -Math.sign(S.gasZ) * rnd(.25, .7) });
  } else {
    for (let i = S.gas.length - 1; i >= 0; i--) { const c = S.gas[i]; c.life -= dt; c.x += c.vx * dt; c.z += c.vz * dt; c.r += .12 * dt; if (c.life <= 0) S.gas.splice(i, 1); }
    if (!S.gas.length) { S.gasState = 0; S.gasT = rnd(110, 170); for (const s of S.soldiers) if (s.ctrl === 0) { s.ai.maskWant = false; s.ai.maskT = rnd(2, 8); } }
  }
}
export function tally(auth) {
  for (let t = 0; t < 2; t++) {
    let n = 0, res = 0; for (let i = t * 100; i < t * 100 + 100; i++) { const s = S.soldiers[i]; if (s.alive || s.lives > 0) n++; res += s.alive ? s.lives - 1 : s.lives; }
    S.count[t].n = n; S.count[t].res = Math.max(0, res);
    if (auth && n === 0 && !S.over) { S.over = true; S.winner = 1 - t; ev({ e: 'end', w: 1 - t }); }
  }
}
function slow() {
  tally(true);
  // crews: re-man free MGs, tanks and aircraft
  for (const m of S.mgs) {
    if (!m.alive) { if (S.time > m.backT) { m.alive = true; m.hp = 150; m.ammo = 250; m.heat = 0; m.over = false; } continue; }
    if (m.user || (m.comer && m.comer.alive && m.comer.ai.state === 4)) continue;
    let b = null, bd = 70 * 70; for (let i = m.team * 100; i < m.team * 100 + 100; i++) { const s = S.soldiers[i]; if (!s.alive || s.ctrl !== 0 || s.veh || s.ai.state !== 1) continue; const d = (s.x - m.x) ** 2 + (s.z - m.z) ** 2; if (d < bd) { bd = d; b = s; } }
    if (b) { m.comer = b; b.ai.state = 4; b.ai.mg = m; b.ai.route = routeAlong(m.team, b.x, m.x); b.ai.ri = 0; }
  }
  for (const v of [...S.tanks, ...S.planes]) {
    if (!v.alive || v.user || S.time < v.holdT || (v.kind === 'plane' && !v.onG)) continue;
    const pool = []; for (let i = v.team * 100; i < v.team * 100 + 100; i++) { const s = S.soldiers[i]; if (s.alive && s.ctrl === 0 && !s.veh && s.ai.state <= 1) pool.push(s); }
    if (pool.length > 12) V.enter(pool[Math.random() * pool.length | 0], v);
  }
  // contextual callouts
  for (let t = 0; t < 2; t++) {
    for (const p of S.planes) if (p.alive && p.team !== t && !p.onG && Math.abs(p.z - sgn(t) * 42) < 60 && Math.abs(p.x) < 140 && p.y < 90) callTeam(t, 4, 40);
    for (const k of S.tanks) if (k.alive && k.team !== t && k.user && k.z * sgn(t) > 6) callTeam(t, 5, 45);
  }
}

export function step(dt) {
  if (S.over) { for (const s of S.soldiers) if (!s.alive && !s.gone) deadPhys(s, dt); return; }
  S.time += dt;
  for (let i = S.timers.length - 1; i >= 0; i--) if (S.time >= S.timers[i].t) { const f = S.timers[i].f; S.timers.splice(i, 1); f(); }
  commander(); artillery(dt); gasStep(dt);
  grid.rebuild();
  for (const s of S.soldiers) {
    if (s.gone) continue;
    if (!s.alive) {
      deadPhys(s, dt);
      if (s.deadT >= RESPAWN) { if (s.lives > 0) respawn(s); else { s.gone = true; ev({ e: 'el', id: s.id, c: [r2(s.x), r2(s.z), r2(s.yaw)] }); } }
      continue;
    }
    if (s.hurtT > 0) s.hurtT -= dt;
    if (!s.hidden) {
      s.inGas = S.gas.length > 0 && gasAt(s.x, s.y, s.z);
      if (s.inGas && !s.mask) damageSoldier(s, 10 * dt, -1, 0, 0, 0, 'gas');
      if (s.ctrl === 2 && !s.veh) { if (probe(s.x, s.z, s.y).wire) s.wireT = .2; }
      if (s.wireT > 0) { s.wireT -= dt; damageSoldier(s, 5 * dt, -1, 0, 0, 0, 'wire'); }
    }
    if (s.alive && s.ctrl === 0 && !s.veh) AI.soldier(s, dt);
  }
  V.step(dt);
  stepProj(dt, true);
  S.slowT -= dt; if (S.slowT <= 0) { S.slowT = .5; slow(); }
  S.histT -= dt;
  if (S.histT <= 0) {
    S.histT = .05; const a = S.hist.length > 24 ? S.hist.shift().a : new Float32Array(800);
    for (let i = 0; i < 200; i++) { const s = S.soldiers[i]; a[i * 4] = s.x; a[i * 4 + 1] = s.y; a[i * 4 + 2] = s.z; a[i * 4 + 3] = s.crouch; }
    S.hist.push({ t: S.time, a });
  }
}
export function deadPhys(s, dt) {
  s.deadT += dt;
  const g = H(s.x, s.z);
  if (s.y > g + .02 || s.dvy > 0) {
    s.dvy -= 9.8 * dt; s.x += s.dvx * dt; s.y += s.dvy * dt; s.z += s.dvz * dt; s.spin += s.spinV * dt;
    if (s.y <= H(s.x, s.z)) { s.y = H(s.x, s.z); s.dvy = 0; s.dvx *= .3; s.dvz *= .3; s.spinV = 0; s.spin = 0; }
  } else { s.x += s.dvx * dt; s.z += s.dvz * dt; const f = Math.max(0, 1 - 5 * dt); s.dvx *= f; s.dvz *= f; s.y = g; }
  s.x = clamp(s.x, -158, 158); s.z = clamp(s.z, -158, 158);
}
export function histAt(t) { let b = null, bd = 1e9; for (const h of S.hist) { const d = Math.abs(h.t - t); if (d < bd) { bd = d; b = h; } } return b && bd < .6 ? b.a : null; }
export { EYE };
