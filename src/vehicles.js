// Mounted machine guns, tanks and biplanes: simulation + models.
import * as THREE from 'three';
import { G, S, ev } from './g.js';
import { PI, clamp, angd, gauss, rnd, r2 } from './util.js';
import { merge, M } from './geo.js';
import { W, H, probe, sgn, AIR, structsIn, damageStruct, S_CONC, march } from './world.js';
import { grid } from './soldiers.js';
import * as SIM from './sim.js';
import * as AI from './ai.js';
import * as FX from './fx.js';

const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);
const _f = new THREE.Vector3(), _u = new THREE.Vector3(), _l = new THREE.Vector3(), _q = new THREE.Quaternion();
export const GEAR = 1.43, STALL = 17;
const hasHuman = t => S.soldiers.some(s => s.team === t && s.ctrl !== 0);

export function create() {
  S.mgs = []; S.tanks = []; S.planes = [];
  for (let t = 0; t < 2; t++) {
    W.mgPos[t].forEach((p, k) => S.mgs.push({ kind: 'mg', id: t * 4 + k, team: t, x: p.x, y: p.y, z: p.z, base: t ? PI : 0, yaw: t ? PI : 0, pitch: 0, ammo: 250, heat: 0, over: false, reloadT: 0, hp: 150, alive: true, user: null, cd: 0, kick: 0, inp: { aimYaw: t ? PI : 0, aimPitch: 0, fire: false, reload: false } }));
    W.depot[t].forEach((p, k) => { const tk = { kind: 'tank', id: t * 2 + k, team: t, home: p, hp: {}, inp: { thr: 0, turn: 0, aimYaw: 0, aimPitch: 0, fire: false, mg: false }, ai: {}, user: null }; resetTank(tk); tk.holdT = 0; S.tanks.push(tk); });
    W.air[t].forEach((p, k) => { const pl = { kind: 'plane', id: t * 2 + k, team: t, home: p, pos: new THREE.Vector3(), q: new THREE.Quaternion(), inp: { pitch: 0, roll: 0, yaw: 0, thrD: 0, fire: false, bomb: false }, ai: {}, user: null }; resetPlane(pl); pl.holdT = 0; S.planes.push(pl); });
  }
}
function resetTank(k) {
  const t = k.team;
  Object.assign(k, { x: k.home.x, z: k.home.z, y: H(k.home.x, k.home.z), yaw: t ? PI : 0, pitch: 0, roll: 0, speed: 0, gunYaw: 0, gunPitch: 0, alive: true, reloadT: 0, mgCd: 0, respawnT: 0, phL: 0, phR: 0, crushT: 0, blocked: false, holdT: S.time + (hasHuman(t) && k.id % 2 ? 80 : 0) });
  Object.assign(k.hp, { hull: 600, trackL: 160, trackR: 160, gun: 130, engine: 220 });
  k.ai = { mode: 'wait', until: 0, tx: k.x, tz: k.z, think: 0, target: null, stuck: 0 }; k.inp.aimYaw = k.yaw;
}
function resetPlane(p) {
  p.pos.set(p.home.x, H(p.home.x, p.home.z) + GEAR, p.home.z); p.q.setFromAxisAngle(Y, PI / 2);
  Object.assign(p, { x: p.pos.x, y: p.pos.y, z: p.pos.z, speed: 0, thr: 0, hp: 100, alive: true, onG: true, engDead: false, bombs: 4, ammo: 400, gunCd: 0, bombCd: 0, respawnT: 0, vy: 0, holdT: S.time + (hasHuman(p.team) && p.id % 2 ? 80 : 0) });
  p.ai = { mode: 'wait', t: S.time + rnd(10, 30), ang: Math.random() * 6, tx: 0, ty: 60, tz: 0, target: null };
}
function pinMG(s, v) { s.x = v.x; s.z = v.z + sgn(v.team) * 1.3; s.y = v.y - 1.3; s.yaw = v.yaw; s.pitch = v.pitch; s.spd = 0; }
export function enter(s, v) {
  if (v.user) leave(v.user);
  if (s.veh) leave(s);
  v.user = s; s.veh = v; s.hidden = v.kind !== 'mg'; s.crouch = 0;
  if (s.ctrl === 0) s.ai.state = 5;
  if (v.kind === 'mg') pinMG(s, v);
}
export function leave(s, dead) {
  const v = s.veh; if (!v) return;
  v.user = null; s.veh = null; s.hidden = false;
  const i = v.inp; i.fire = false; if (v.kind === 'tank') { i.thr = i.turn = 0; i.mg = false; } if (v.kind === 'plane') { i.pitch = i.roll = i.yaw = i.thrD = 0; }
  if (v.kind !== 'mg') { const yw = v.kind === 'tank' ? v.yaw : 0; s.x = clamp(v.x + Math.cos(yw) * 3, -158, 158); s.z = clamp(v.z - Math.sin(yw) * 3, -158, 158); s.y = dead && v.kind === 'plane' ? v.y : H(s.x, s.z); }
  else { s.z = v.z + sgn(v.team) * 2.3; s.y = H(s.x, s.z); }
  if (!dead && s.ctrl === 0) { const sl = W.slots[s.team][s.slot]; s.ai.state = 0; s.ai.route = [[sl.x, sl.z]]; s.ai.ri = 0; }
}
export function nearVehicle(s) {
  let best = null, bd = 1e9;
  const tr = (v, r) => { if (!v.alive || v.team !== s.team) return; const d = Math.hypot(v.x - s.x, v.z - s.z); if (d < r && d < bd && Math.abs(v.y - s.y) < 4) { bd = d; best = v; } };
  for (const v of S.mgs) tr(v, 3.2); for (const v of S.tanks) tr(v, 6); for (const v of S.planes) if (v.onG) tr(v, 5.5);
  return best;
}
export function interact(s) {
  if (!s.alive) return;
  if (s.veh) { if (s.veh.kind === 'plane' && !(s.veh.onG && s.veh.speed < 4)) return; leave(s); return; }
  const v = nearVehicle(s); if (!v || (v.user && v.user.ctrl !== 0)) return;
  enter(s, v);
}

// ---------------- simulation ----------------
export function step(dt) {
  for (const m of S.mgs) stepMG(m, dt);
  for (const k of S.tanks) stepTank(k, dt);
  for (const p of S.planes) stepPlane(p, dt);
}
function stepMG(m, dt) {
  m.heat = Math.max(0, m.heat - 9 * dt); if (m.over && m.heat < 35) m.over = false;
  if (m.reloadT > 0) { m.reloadT -= dt; if (m.reloadT <= 0) m.ammo = 250; }
  const u = m.user; if (!m.alive || !u) { m.cd = 0; return; }
  if (u.ctrl === 0) AI.mg(m, dt);
  const i = m.inp;
  m.yaw = m.base + clamp(angd(m.base, i.aimYaw), -.95, .95); m.pitch = clamp(i.aimPitch, -.3, .45);
  pinMG(u, m);
  if ((m.ammo === 0 || (i.reload && m.ammo < 250)) && m.reloadT <= 0) { m.reloadT = 5; ev({ e: 'snd', k: 'mgreload', p: [r2(m.x), r2(m.y), r2(m.z)] }); }
  if (i.fire && !m.over && m.reloadT <= 0 && m.ammo > 0) {
    m.cd -= dt;
    while (m.cd <= 0 && m.ammo > 0 && !m.over) {
      m.cd += .115; m.ammo--; m.heat += 2.1; if (m.heat >= 100) { m.over = true; ev({ e: 'snd', k: 'hiss', p: [r2(m.x), r2(m.y), r2(m.z)] }); }
      const yw = m.yaw + gauss() * .011, pt = m.pitch + gauss() * .011, cp = Math.cos(pt), dx = Math.sin(yw) * cp, dy = Math.sin(pt), dz = Math.cos(yw) * cp;
      SIM.fireShot(u, 2, m.x + dx * 1.1, m.y + .05 + dy * 1.1, m.z + dz * 1.1, dx, dy, dz);
    }
  } else m.cd = Math.min(m.cd, 0);
}
export function damageMG(m, dmg) {
  if (!m.alive) return; m.hp -= dmg;
  if (m.hp <= 0) { m.alive = false; m.backT = S.time + 75; const u = m.user; if (u) { leave(u); } ev({ e: 'vd', k: 'mg', id: m.id }); }
}
const tloc = (k, x, z, o) => { const dx = x - k.x, dz = z - k.z, s = Math.sin(k.yaw), c = Math.cos(k.yaw); o[0] = dx * c - dz * s; o[1] = dx * s + dz * c; return o; };
const _lc = [0, 0];
function stepTank(k, dt) {
  if (!k.alive) { k.respawnT -= dt; if (k.respawnT <= 0) resetTank(k); return; }
  const u = k.user, inp = k.inp; if (u && u.ctrl === 0) AI.tank(k, dt); if (!u) { inp.thr = inp.turn = 0; inp.fire = inp.mg = false; }
  const h = k.hp, eng = h.engine > 0, L = h.trackL > 0, R = h.trackR > 0;
  let thr = inp.thr, turn = inp.turn;
  if (!eng || (!L && !R)) { thr = 0; turn = 0; } else if (!L || !R) { turn = clamp(turn * .4 + (L ? -1 : 1) * Math.abs(thr) * .6, -1, 1); thr *= .3; }
  k.speed += (thr * 3.1 * (.5 + .5 * h.engine / 220) - k.speed) * Math.min(1, dt * 1.2);
  k.yaw += turn * .55 * dt;
  const sy = Math.sin(k.yaw), cy = Math.cos(k.yaw);
  const nx = clamp(k.x + sy * k.speed * dt, -150, 150), nz = clamp(k.z + cy * k.speed * dt, -150, 150);
  k.crushT -= dt;
  if (k.crushT <= 0 && Math.abs(k.speed) > .2) {
    k.crushT = .15; let block = false;
    structsIn(nx, nz, 5, s => {
      tloc(k, s.x, s.z, _lc); const ext = Math.max(s.hx, s.hz);
      if (Math.abs(_lc[0]) > 1.9 + ext * .6 || Math.abs(_lc[1]) > 4 + ext * .4 || s.y - s.hy > k.y + 2.3 || s.y + s.hy < k.y - .3) return;
      if (s.type === S_CONC) { if (!s.deck && _lc[1] * Math.sign(k.speed) > 1) block = true; } else if (!s.deck) damageStruct(s, 999);
    });
    k.blocked = block;
    grid.near(nx, nz, 4.6, e => { if (e.team !== k.team && e.alive) { tloc(k, e.x, e.z, _lc); if (Math.abs(_lc[0]) < 1.9 && Math.abs(_lc[1]) < 4 && e.y < k.y + 2) SIM.damageSoldier(e, 200, u ? u.id : -1, 0, 1, 0, 'crush'); } });
  }
  if (k.blocked) k.speed *= .5; else { k.x = nx; k.z = nz; }
  const g = (x, z) => probe(x, z, k.y + 1).g;
  const hf = g(k.x + sy * 3.2, k.z + cy * 3.2), hb = g(k.x - sy * 3.2, k.z - cy * 3.2), hl = g(k.x + cy * 1.5, k.z - sy * 1.5), hr = g(k.x - cy * 1.5, k.z + sy * 1.5), hc = g(k.x, k.z);
  k.y += (Math.max(hc, (hf + hb) / 2, (hl + hr) / 2) - k.y) * Math.min(1, dt * 4);
  k.pitch += (Math.atan2(hf - hb, 6.4) - k.pitch) * Math.min(1, dt * 3); k.roll += (Math.atan2(hl - hr, 3) - k.roll) * Math.min(1, dt * 3);
  k.phL += (k.speed - turn * .8) * dt; k.phR += (k.speed + turn * .8) * dt;
  k.gunYaw += clamp(clamp(angd(k.yaw, inp.aimYaw), -.75, .75) - k.gunYaw, -.9 * dt, .9 * dt);
  k.gunPitch += clamp(clamp(inp.aimPitch, -.14, .3) - k.gunPitch, -.5 * dt, .5 * dt);
  k.reloadT -= dt; k.mgCd -= dt;
  if (!u) return;
  const yw = k.yaw + k.gunYaw, pt = k.gunPitch + k.pitch;
  if (inp.fire && k.reloadT <= 0 && h.gun > 0) {
    k.reloadT = 4; const cp = Math.cos(pt), dx = Math.sin(yw) * cp, dy = Math.sin(pt), dz = Math.cos(yw) * cp, ox = k.x + dx * 5.4, oy = k.y + 1.7 + dy * 5.4, oz = k.z + dz * 5.4;
    const hit = march(ox, oy, oz, dx, dy, dz, 320); let t = hit.t;
    const vh = SIM.rayVeh(ox, oy, oz, dx, dy, dz, t, k.team); if (vh.ref) t = vh.t;
    ev({ e: 'cn', p: [r2(ox), r2(oy), r2(oz)], d: [r2(dx), r2(dy), r2(dz)] });
    const hx = ox + dx * t, hy = oy + dy * t, hz = oz + dz * t;
    if (vh.ref && vh.kind === 4) { tloc(vh.ref, hx, hz, _lc); damageTank(vh.ref, 280, _lc[0], _lc[1], u.id); }
    if (vh.ref && vh.kind === 5) damagePlane(vh.ref, 200, u.id);
    SIM.explode(hx - dx * .5, hy - dy * .5 + .2, hz - dz * .5, 3.4, k.team, u.id, 3);
  }
  if (inp.mg && k.mgCd <= 0) {
    k.mgCd = .13; const y2 = yw + gauss() * .012, p2 = pt + gauss() * .012, cp = Math.cos(p2), dx = Math.sin(y2) * cp, dy = Math.sin(p2), dz = Math.cos(y2) * cp;
    SIM.fireShot(u, 4, k.x + dx * 4.8, k.y + 2.1 + dy * 4.8, k.z + dz * 4.8, dx, dy, dz);
  }
}
export function damageTank(k, dmg, lx, lz, by) {
  if (!k.alive) return; const h = k.hp, c = Math.abs(lx) > 1.25 ? (lx > 0 ? 'trackL' : 'trackR') : lz > 2.6 ? 'gun' : lz < -2.4 ? 'engine' : 'hull';
  h[c] = Math.max(0, h[c] - dmg); if (c !== 'hull') h.hull -= dmg * .45;
  if (h.hull <= 0) {
    h.hull = 0; k.alive = false; k.respawnT = 60; k.speed = 0; const u = k.user;
    ev({ e: 'vd', k: 'tank', id: k.id });
    if (u) SIM.damageSoldier(u, 999, by, 0, 3, 0, 'x');
    SIM.explode(k.x, k.y + 1.6, k.z, 5.5, -1, by, 4);
  }
}
export function damagePlane(p, dmg, by) {
  if (!p.alive) return; p.hp -= dmg;
  if (p.hp <= 0) { p.hp = 0; if (p.onG) crashPlane(p, by); else if (!p.engDead) { p.engDead = true; p.killer = by; ev({ e: 'snd', k: 'engdie', p: [r2(p.x), r2(p.y), r2(p.z)] }); } }
}
function crashPlane(p, by) {
  p.alive = false; p.respawnT = 45; const u = p.user;
  ev({ e: 'vd', k: 'plane', id: p.id, p: [r2(p.x), r2(p.y), r2(p.z)] });
  if (u) SIM.damageSoldier(u, 999, by === undefined ? (p.killer ?? -1) : by, 0, 2, 0, 'x');
  SIM.explode(p.pos.x, Math.max(p.pos.y - GEAR, H(p.pos.x, p.pos.z)), p.pos.z, 5 + p.bombs * .7, -1, p.killer ?? -1, 4);
}
function stepPlane(p, dt) {
  if (!p.alive) { p.respawnT -= dt; if (p.respawnT <= 0) resetPlane(p); return; }
  const u = p.user, inp = p.inp; if (u && u.ctrl === 0) AI.plane(p, dt);
  if (!u) { inp.pitch = inp.roll = inp.yaw = inp.thrD = 0; inp.fire = false; if (p.onG) p.thr = Math.max(0, p.thr - dt); }
  if (p.engDead) p.thr = 0; else p.thr = clamp(p.thr + inp.thrD * .7 * dt, 0, 1);
  const pw = p.hp < 50 ? .5 + p.hp / 100 : 1, pos = p.pos;
  _f.copy(Z).applyQuaternion(p.q);
  if (p.onG) {
    const g = H(pos.x, pos.z);
    p.speed += (p.thr * 7.5 * pw - .0045 * p.speed * p.speed - (p.speed > .1 ? .9 : 0)) * dt; if (p.speed < 0) p.speed = 0;
    const yaw = Math.atan2(_f.x, _f.z) + inp.yaw * .9 * dt * (p.speed > .2 ? Math.min(1, p.speed / 4 + .2) : 0);
    p.q.setFromAxisAngle(Y, yaw);
    pos.x = clamp(pos.x + Math.sin(yaw) * p.speed * dt, -158, 158); pos.z = clamp(pos.z + Math.cos(yaw) * p.speed * dt, -158, 158); pos.y = g + GEAR; p.vy = 0;
    if (p.speed > 19 && inp.pitch > .15) { p.onG = false; p.q.multiply(_q.setFromAxisAngle(X, -.14)); pos.y += .25; }
    else if (p.speed > 12 && Math.abs(Math.abs(pos.z) - AIR) > 15) damagePlane(p, 70 * dt, -1);
    else if (p.speed > 30 && Math.abs(pos.x) > 155) crashPlane(p, -1);
    if (p.speed < 1.5 && Math.abs(pos.z - sgn(p.team) * AIR) < 14) { p.bombs = 4; p.ammo = 400; p.hp = Math.min(100, p.hp + 6 * dt); }
  } else {
    const auth = clamp(p.speed / 24, 0, 1.15) * (p.engDead ? .3 : 1) * (p.hp < 40 ? .7 : 1);
    p.q.multiply(_q.setFromAxisAngle(X, -inp.pitch * 1.3 * auth * dt)); p.q.multiply(_q.setFromAxisAngle(Z, inp.roll * 2.4 * auth * dt)); p.q.multiply(_q.setFromAxisAngle(Y, inp.yaw * .5 * auth * dt));
    _l.copy(X).applyQuaternion(p.q);
    const lf = clamp((p.speed / STALL) * (p.speed / STALL), 0, 1);
    p.q.premultiply(_q.setFromAxisAngle(Y, -_l.y * 9.8 / Math.max(p.speed, 14) * lf * dt * 1.25));
    if (lf < 1 || p.engDead) {
      _f.copy(Z).applyQuaternion(p.q); _u.set(0, -1, 0); _l.crossVectors(_f, _u);
      if (_l.lengthSq() > 1e-4) { _l.normalize(); p.q.premultiply(_q.setFromAxisAngle(_l, ((1 - lf) * 1.4 + (p.engDead ? .3 : 0)) * dt)); }
      if (p.engDead) p.q.multiply(_q.setFromAxisAngle(Z, (p.id % 2 ? 1 : -1) * 1.1 * dt));
    }
    p.q.normalize(); _f.copy(Z).applyQuaternion(p.q);
    p.speed = clamp(p.speed + (p.thr * 7.5 * pw - .0045 * p.speed * p.speed - 9.8 * _f.y) * dt, 2, 75);
    p.vy = _f.y * p.speed - 9.8 * (1 - lf) * 1.3;
    pos.x += _f.x * p.speed * dt; pos.z += _f.z * p.speed * dt; pos.y = Math.min(240, pos.y + p.vy * dt);
    if (Math.hypot(pos.x, pos.z) > 430) p.q.premultiply(_q.setFromAxisAngle(Y, clamp(angd(Math.atan2(_f.x, _f.z), Math.atan2(-pos.x, -pos.z)), -1, 1) * .9 * dt));
    const g = Math.abs(pos.x) < 160 && Math.abs(pos.z) < 160 ? probe(pos.x, pos.z, pos.y - GEAR).g : -.6;
    if (pos.y - GEAR <= g) {
      _l.copy(X).applyQuaternion(p.q);
      const flat = Math.abs(H(pos.x + _f.x * 3, pos.z + _f.z * 3) - H(pos.x - _f.x * 3, pos.z - _f.z * 3)) < 1.2;
      if (p.vy > -5.5 && Math.abs(_l.y) < .35 && _f.y > -.3 && p.speed < 40 && !p.engDead && flat) { p.onG = true; pos.y = g + GEAR; } else { pos.y = g + GEAR; crashPlane(p); }
    }
  }
  p.x = pos.x; p.y = pos.y; p.z = pos.z;
  if (!p.alive || !u) return;
  if (inp.fire && p.ammo > 0 && !p.engDead) {
    p.gunCd -= dt;
    while (p.gunCd <= 0 && p.ammo > 0) {
      p.gunCd += .09; p.ammo--; _u.copy(Y).applyQuaternion(p.q); _l.copy(X).applyQuaternion(p.q);
      const sd = (p.ammo & 1 ? .22 : -.22), dx = _f.x + gauss() * .012, dy = _f.y + gauss() * .012, dz = _f.z + gauss() * .012, n = 1 / Math.hypot(dx, dy, dz);
      SIM.fireShot(u, 3, pos.x + _f.x * 3.2 + _u.x * .55 + _l.x * sd, pos.y + _f.y * 3.2 + _u.y * .55 + _l.y * sd, pos.z + _f.z * 3.2 + _u.z * .55 + _l.z * sd, dx * n, dy * n, dz * n);
    }
  } else p.gunCd = Math.min(p.gunCd, 0);
  p.bombCd -= dt;
  if (inp.bomb) { inp.bomb = false; if (p.bombs > 0 && !p.onG && p.bombCd <= 0) { p.bombs--; p.bombCd = .45; SIM.addProj(2, pos.x, pos.y - 1.2, pos.z, _f.x * p.speed, p.vy, _f.z * p.speed, 99, p.team, u.id); } }
}

// ---------------- models ----------------
const PROF = [[-3.9, .55], [-3.25, 0], [2.7, 0], [4.05, 1.3], [3.3, 2.35], [-2.7, 2.35], [-4, 1.5]], NL = 42;
let pathLen = 0; const segs = [];
PROF.forEach((a, i) => { const b = PROF[(i + 1) % PROF.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]); segs.push({ a, b, l, s: pathLen, ang: Math.atan2(b[1] - a[1], b[0] - a[0]) }); pathLen += l; });
let R = null;
const sph = (r, a = 10, b = 8) => new THREE.SphereGeometry(r, a, b), cyl = (a, b, h, n = 10) => new THREE.CylinderGeometry(a, b, h, n), box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
function profGeo(depth) { const sh = new THREE.Shape(); PROF.forEach((p, i) => i ? sh.lineTo(p[0], p[1]) : sh.moveTo(p[0], p[1])); sh.closePath(); const g = new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: false }); g.rotateY(-PI / 2); g.translate(depth / 2, 0, 0); return g; }
export function initRender(scene) {
  const metal = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .62, metalness: .45 }), cloth = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .85, metalness: .02 });
  const ST = [.1, .1, .11], WD = [.3, .2, .11];
  R = { mgs: [], tanks: [], planes: [], scene };
  for (const m of S.mgs) {
    const g = new THREE.Group(), piv = new THREE.Group(); g.position.set(m.x, m.y, m.z);
    const tri = new THREE.Mesh(merge([[box(.05, .5, .05), M(.28, -.25, .2, .5, 0, -.5), ST], [box(.05, .5, .05), M(-.28, -.25, .2, .5, 0, .5), ST], [box(.05, .55, .05), M(0, -.25, -.3, -.6, 0, 0), ST], [cyl(.06, .08, .1), M(0, -.03, 0), ST]]), metal);
    piv.add(new THREE.Mesh(merge([[box(.11, .13, .5), M(0, .06, -.1), ST, .1], [cyl(.055, .055, .72, 12), M(0, .07, .5, PI / 2, 0, 0), [.2, .21, .2], .05], [cyl(.02, .025, .1, 8), M(0, .07, .9, PI / 2, 0, 0), ST],
    [box(.02, .14, .02), M(.05, .06, -.4), ST], [box(.02, .14, .02), M(-.05, .06, -.4), ST], [box(.14, .03, .03), M(0, .0, -.41), WD], [box(.2, .16, .12), M(.24, -.04, -.05), [.2, .22, .16]], [box(.03, .05, .03), M(0, .17, .2), ST]]), metal));
    const belt = new THREE.InstancedMesh(cyl(.008, .008, .07, 5), new THREE.MeshStandardMaterial({ color: 0xb08d3c, metalness: .8, roughness: .35 }), 14);
    for (let i = 0; i < 14; i++) belt.setMatrixAt(i, M(.06 + i * .013, .08 - i * i * .0006, -.05, PI / 2, 0, 0)); piv.add(belt);
    g.add(tri, piv); g.traverse(o => { if (o.isMesh) o.castShadow = true; }); scene.add(g); R.mgs.push({ g, piv, belt });
  }
  R.links = new THREE.InstancedMesh(box(.66, .05, pathLen / NL * .86), new THREE.MeshStandardMaterial({ color: 0x1c1a18, roughness: .7, metalness: .6 }), S.tanks.length * 2 * NL);
  R.links.frustumCulled = false; R.links.castShadow = true; scene.add(R.links);
  for (const k of S.tanks) {
    const C = k.team ? [.15, .16, .19] : [.5, .48, .4], D = k.team ? [.08, .08, .09] : [.3, .29, .25], g = new THREE.Group();
    const hull = profGeo(2.4); hull.scale(1, .9, .93); hull.translate(0, .22, 0);
    const fr = () => { const f = profGeo(.56); f.scale(1, .95, .97); f.translate(0, .06, 0); return f; };
    const body = new THREE.Mesh(merge([[hull, null, C, .05], [fr(), M(1.55, 0, 0), D], [fr(), M(-1.55, 0, 0), D],
    [box(.5, .95, 2.1), M(2.1, 1.25, .3), C, .05], [box(.5, .95, 2.1), M(-2.1, 1.25, .3), C, .05], [cyl(.06, .07, .9), M(2.35, 1.25, 1.2, PI / 2, 0, -.5), ST], [cyl(.06, .07, .9), M(-2.35, 1.25, 1.2, PI / 2, 0, .5), ST],
    [box(1.1, .45, 1.3), M(0, 2.5, .7), C, .05], [cyl(.07, .07, .9), M(.6, 2.7, -1.7), ST], [box(2.2, .06, .5), M(0, 2.36, -2.2), D]]), metal);
    const gun = new THREE.Group(); gun.position.set(0, 1.6, 3.45);
    gun.add(new THREE.Mesh(merge([[sph(.36), null, D], [cyl(.085, .11, 2, 10), M(0, 0, 1, PI / 2, 0, 0), ST]]), metal));
    g.add(body, gun); g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } }); g.rotation.order = 'YXZ'; scene.add(g); R.tanks.push({ g, gun, body });
  }
  for (const p of S.planes) {
    const C = p.team ? [.1, .11, .16] : [.78, .74, .6], A = p.team ? [.08, .16, .55] : [.6, .06, .05], g = new THREE.Group(), parts = [
      [cyl(.5, .14, 6.2, 12), M(0, 0, -.6, PI / 2, 0, 0), C, .04], [cyl(.52, .5, .7, 12), M(0, 0, 2.7, PI / 2, 0, 0), A], [box(9.4, .1, 1.6), M(0, 1.55, .9), C, .04], [box(8.6, .1, 1.4), M(0, -.25, .6), C, .04],
      [box(3, .06, 1), M(0, .1, -3.4), C], [box(.06, 1, .9), M(0, .6, -3.5), A], [cyl(.38, .38, .12, 12), M(.9, -1.05, 1.3, 0, 0, PI / 2), [.06, .06, .06]], [cyl(.38, .38, .12, 12), M(-.9, -1.05, 1.3, 0, 0, PI / 2), [.06, .06, .06]],
      [cyl(.03, .03, 1.9, 6), M(0, -1.05, 1.3, 0, 0, PI / 2), ST], [box(.05, .9, .05), M(.7, -.65, 1.2, 0, 0, .3), WD], [box(.05, .9, .05), M(-.7, -.65, 1.2, 0, 0, -.3), WD], [box(.05, .5, .05), M(0, -.3, -3.5, .5, 0, 0), WD],
      [cyl(.03, .03, .9, 6), M(.22, .55, 1.7, PI / 2, 0, 0), ST], [cyl(.03, .03, .9, 6), M(-.22, .55, 1.7, PI / 2, 0, 0), ST], [box(.6, .02, .7), M(0, .5, -.75), [.03, .03, .03]]];
    for (const sx of [-2.7, 2.7]) for (const sz of [.3, 1.2]) parts.push([cyl(.03, .03, 1.8, 6), M(sx, .65, sz), WD]);
    for (const sx of [-.45, .45]) parts.push([cyl(.025, .025, 1.15, 6), M(sx, 1, .9, 0, 0, sx * .3), WD]);
    const body = new THREE.Mesh(merge(parts), cloth), prop = new THREE.Mesh(merge([[box(2.7, .22, .05), null, WD], [cyl(.1, .1, .25), M(0, 0, 0, PI / 2, 0, 0), ST]]), metal); prop.position.z = 3.12;
    const disc = new THREE.Mesh(new THREE.CircleGeometry(1.35, 20), new THREE.MeshBasicMaterial({ color: 0x1a1612, transparent: true, opacity: .16, side: THREE.DoubleSide, depthWrite: false })); disc.position.z = 3.13;
    const pilot = new THREE.Mesh(merge([[sph(.2), M(0, 0, 0), [.86, .58, .55]], [cyl(.08, .09, .14), M(0, -.03, .22, PI / 2, 0, 0), [.72, .43, .42]]]), cloth); pilot.position.set(0, .78, -.75);
    g.add(body, prop, disc, pilot); body.castShadow = prop.castShadow = true; scene.add(g); R.planes.push({ g, prop, disc, pilot, body, smokeT: 0 });
  }
}
const LM = new THREE.Matrix4(), LO = new THREE.Matrix4(), E = new THREE.Euler();
export function render(dt) {
  if (!R) return;
  S.mgs.forEach((m, i) => {
    const r = R.mgs[i]; r.g.visible = m.alive; r.piv.rotation.set(-m.pitch, m.yaw, 0, 'YXZ'); m.kick = Math.max(0, m.kick - dt * 8);
    r.piv.position.z = -Math.cos(m.yaw) * m.kick * .03; r.piv.position.x = -Math.sin(m.yaw) * m.kick * .03;
    const n = Math.ceil(m.ammo / 250 * 14) * (m.reloadT > 0 ? 0 : 1); if (r.belt.count !== n) r.belt.count = n;
    if (m.alive && m.over && Math.random() < dt * 14) FX.smoke(m.x + Math.sin(m.yaw) * .6, m.y + .1, m.z + Math.cos(m.yaw) * .6, .35, 1.2, .9, 0, 1.2, 0, .3);
  });
  S.tanks.forEach((k, i) => {
    const r = R.tanks[i]; r.g.position.set(k.x, k.y, k.z); r.g.rotation.set(-k.pitch, k.yaw, k.roll); r.gun.rotation.set(-k.gunPitch, k.gunYaw, 0, 'YXZ');
    const dead = !k.alive; if (r.dead !== dead) { r.dead = dead; r.body.material = r.body.material.clone(); r.body.material.color.setScalar(dead ? .25 : 1); }
    r.g.updateMatrix();
    for (let sd = 0; sd < 2; sd++) {
      const ph = (sd ? k.phR : k.phL), x = sd ? -1.55 : 1.55;
      for (let n = 0; n < NL; n++) {
        let d = ((n / NL * pathLen - ph) % pathLen + pathLen) % pathLen, sg = segs[0];
        for (const s of segs) if (d >= s.s && d < s.s + s.l) { sg = s; break; }
        const u = (d - sg.s) / sg.l;
        LM.makeRotationFromEuler(E.set(-sg.ang, 0, 0)); LM.setPosition(x, sg.a[1] + (sg.b[1] - sg.a[1]) * u + .03, sg.a[0] + (sg.b[0] - sg.a[0]) * u);
        LO.multiplyMatrices(r.g.matrix, LM); R.links.setMatrixAt((i * 2 + sd) * NL + n, LO);
      }
    }
    if (k.alive && k.user && Math.random() < dt * (6 + Math.abs(k.speed) * 5)) FX.smoke(k.x - Math.sin(k.yaw) * 1.7, k.y + 3.1, k.z - Math.cos(k.yaw) * 1.7, .5, 1.8, .25, 0, 1.6, 0, .35);
    if ((dead || k.hp.engine <= 0 || k.hp.hull < 200) && Math.random() < dt * 9) FX.smoke(k.x + rnd(-1, 1), k.y + 2.4, k.z + rnd(-2, 2), 1.4, 3.5, .1, 0, 2.2, 0, .5);
    if (dead && Math.random() < dt * 6) FX.flame(k.x + rnd(-1, 1), k.y + 2.2, k.z + rnd(-2, 1), .9);
  });
  R.links.instanceMatrix.needsUpdate = true;
  S.planes.forEach((p, i) => {
    const r = R.planes[i]; r.g.visible = p.alive; if (!p.alive) return;
    r.g.position.copy(p.pos); r.g.quaternion.copy(p.q); r.prop.rotation.z += (p.engDead ? 2 : 6 + p.thr * 60) * dt; r.disc.visible = p.thr > .25 && !p.engDead; r.prop.visible = !r.disc.visible || true;
    r.pilot.visible = !!p.user && !(p.user.fp);
    r.smokeT -= dt;
    if (r.smokeT <= 0 && (p.hp < 50 || p.engDead)) { r.smokeT = p.engDead ? .025 : .06; FX.smoke(p.x, p.y, p.z, p.engDead ? 1.6 : 1, p.engDead ? 5 : 2.5, p.engDead ? .08 : .3, 0, .3, 0, .55); if (p.engDead) FX.flame(p.x, p.y, p.z, 1.1); }
  });
}
export const planeForward = (p, o) => o.copy(Z).applyQuaternion(p.q);
