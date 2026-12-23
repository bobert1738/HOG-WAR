// Autonomous behaviour for infantry, machine-gunners, tank crews and pilots.
import * as THREE from 'three';
import { S } from './g.js';
import { PI, clamp, angd, gauss, rnd } from './util.js';
import { W, H, los, trenchZ, sgn, routeAlong } from './world.js';
import { grid, EYE, height } from './soldiers.js';
import * as SIM from './sim.js';
import * as V from './vehicles.js';

// states: 0 to-slot, 1 hold trench, 2 charge, 3 assault enemy trench, 4 to-MG, 5 in vehicle
const hyp = Math.hypot;
function turnTo(s, yaw, dt, rate = 7) { s.yaw += clamp(angd(s.yaw, yaw), -rate * dt, rate * dt); }
function follow(s, tx, tz, sp, dt) {
  const dx = tx - s.x, dz = tz - s.z, d = hyp(dx, dz);
  if (d > .15) { turnTo(s, Math.atan2(dx, dz), dt, 9); SIM.moveSoldier(s, dx / d, dz / d, sp, dt); } else SIM.moveSoldier(s, 0, 0, 0, dt);
  return d;
}
const seen = (s, e) => los(s.x, s.y + EYE, s.z, e.x, e.y + height(e) - .2, e.z);
export function startCharge(s) {
  const a = s.ai; a.state = 2; a.gx = clamp(s.x + rnd(-8, 8), -120, 120); a.gz = trenchZ(1 - s.team, a.gx); a.timer = S.time + rnd(75, 100); a.st = rnd(0, 1.4); s.crouch = 0;
}
function retreat(s) { const a = s.ai, sl = W.slots[s.team][s.slot]; a.state = 0; a.route = [[s.x, trenchZ(s.team, s.x)], ...routeAlong(s.team, s.x, sl.x)]; a.ri = 0; s.weapon = 0; }
function maskLogic(s, dt) {
  const a = s.ai;
  if (a.maskT > 0) { a.maskT -= dt; if (a.maskT <= 0) s.mask = a.maskWant; }
  else if (s.inGas && !s.mask) { a.maskWant = true; a.maskT = rnd(.4, 1.5); }
}
function aimAt(s, e, dt) {
  const dx = e.x - s.x, dz = e.z - s.z, d = hyp(dx, dz), ty = e.y + (d > 25 ? height(e) - .28 : height(e) * .65);
  turnTo(s, Math.atan2(dx, dz), dt); s.pitch += (Math.atan2(ty - (s.y + EYE - .5 * s.cr), d) - s.pitch) * Math.min(1, dt * 8); s.aimT = .6;
}
function shoot(s, tx, ty, tz, extra) {
  const a = s.ai, oy = s.y + EYE - .5 * s.cr; let dx = tx - s.x, dy = ty - oy, dz = tz - s.z; const d = hyp(dx, dy, dz) || 1;
  const sg = .011 + extra + (s.mask ? .006 : 0) + d * .00006;
  dx = dx / d + gauss() * sg; dy = dy / d + gauss() * sg; dz = dz / d + gauss() * sg; const n = 1 / hyp(dx, dy, dz);
  SIM.fireShot(s, 0, s.x + dx * n * .4, oy, s.z + dz * n * .4, dx * n, dy * n, dz * n);
  a.fireT = rnd(1.5, 3.4); if (++a.shots >= 5) { a.shots = 0; a.fireT += 2.8; }
}
const shootAt = (s, e, extra) => { const d = hyp(e.x - s.x, e.z - s.z); shoot(s, e.x, e.y + (d > 25 ? height(e) - .28 : height(e) * .65), e.z, extra); };
function throwAt(s, tx, tz) {
  const dx = tx - s.x, dz = tz - s.z, d = hyp(dx, dz) || 1, v = clamp(Math.sqrt(d * 9.8 / .99), 6, 17);
  SIM.throwGrenade(s, s.x, s.y + 1.6, s.z, dx / d * v * .74, v * .67, dz / d * v * .74);
}
function think(s) {
  const a = s.ai; a.peek = Math.random() < (a.alert > 0 ? .9 : .35);
  let best = null, bd = 1e9;
  grid.near(s.x, s.z, 32, e => { if (e.team !== s.team && e.alive) { const d = (e.x - s.x) ** 2 + (e.z - s.z) ** 2; if (d < bd) { bd = d; best = e; } } });
  if (best) { a.target = best; a.tdist = Math.sqrt(bd); a.los = seen(s, best); }
  else {
    let tg = a.target, ok = false; if (tg && (!tg.alive || tg.hidden)) tg = null;
    if (tg) { a.tdist = hyp(tg.x - s.x, tg.z - s.z); ok = a.tdist < 200 && seen(s, tg); }
    if (!ok) {
      tg = null; bd = 1e9;
      for (let k = 0; k < 6; k++) { const e = S.soldiers[(1 - s.team) * 100 + (Math.random() * 100 | 0)]; if (!e.alive || e.hidden) continue; const d = hyp(e.x - s.x, e.z - s.z); if (d < 190 && d < bd && seen(s, e)) { bd = d; tg = e; } }
      a.tdist = bd; ok = !!tg;
    }
    a.target = tg; a.los = ok;
  }
  a.air = null;
  if (!a.target && a.state === 1 && Math.random() < .5) for (const p of S.planes) if (p.alive && p.team !== s.team && !p.onG && hyp(p.x - s.x, p.y - s.y, p.z - s.z) < 170) a.air = p;
  if (s.gren > 0 && a.state >= 1 && a.state <= 3 && Math.random() < .12) {
    if (a.target && a.tdist > 9 && a.tdist < 27) throwAt(s, a.target.x, a.target.z);
    else for (const k of S.tanks) if (k.alive && k.team !== s.team) { const d = hyp(k.x - s.x, k.z - s.z); if (d > 7 && d < 26) { throwAt(s, k.x, k.z); break; } }
  }
  if (s.hurtT > 0 && a.state === 1 && Math.random() < .3) a.reloc = 0;
}
function meleeChase(s, tg, dt) {
  s.weapon = 3; const d = follow(s, tg.x, tg.z, 5.6, dt);
  if (d < 1.9 && s.ai.fireT <= 0) { s.yaw = Math.atan2(tg.x - s.x, tg.z - s.z); SIM.melee(s); s.ai.fireT = .9; }
}
export function soldier(s, dt) {
  const a = s.ai; maskLogic(s, dt);
  a.duckT -= dt; a.fireT -= dt; a.alert -= dt; a.thinkT -= dt;
  if (a.thinkT <= 0) { a.thinkT = .35 + Math.random() * .25; think(s); }
  const tg = a.target && a.target.alive ? a.target : null;
  switch (a.state) {
    case 0: case 4: {
      s.crouch = 0; s.weapon = 0; const r = a.route;
      if (!r || a.ri >= r.length) {
        const m = a.mg;
        if (a.state === 4 && m) { if (m.comer === s) m.comer = null; if (m.alive && !m.user && hyp(m.x - s.x, m.z - s.z) < 4) { V.enter(s, m); break; } }
        a.state = 1;
      } else {
        const p = r[a.ri], d = follow(s, p[0], p[1], 3.9, dt); if (d < .7) a.ri++;
        if (d > 1 && s.spd < .3) { a.stuck = (a.stuck || 0) + dt; if (a.stuck > 4) { a.ri++; a.stuck = 0; } } else a.stuck = 0;
        if (tg && a.tdist < 30 && a.los && a.fireT <= 0) { s.yaw = Math.atan2(tg.x - s.x, tg.z - s.z); shootAt(s, tg, .02); }
      }
      break;
    }
    case 1: {
      const sl = W.slots[s.team][s.slot], hx = clamp(sl.x + (a.off || 0), -120, 120), hz = trenchZ(s.team, hx), d = hyp(hx - s.x, hz - s.z), duck = a.duckT > 0;
      if (d > 1.2) { follow(s, hx, hz, 3, dt); s.crouch = 0; break; }
      SIM.moveSoldier(s, 0, 0, 0, dt);
      if (tg && a.tdist < 14) { a.state = 3; a.timer = S.time + 6; a.wx = s.x; a.home = 1; break; }   // enemy in our trench: fight hand-to-hand
      if (tg && !duck) { aimAt(s, tg, dt); s.crouch = (a.fireT > 1.1 && a.alert <= 0) ? 1 : 0; if (a.fireT <= 0 && a.los && s.cr < .25) shootAt(s, tg, 0); }
      else if (a.air && !duck) { const p = a.air, dx = p.x - s.x, dz = p.z - s.z; turnTo(s, Math.atan2(dx, dz), dt); s.pitch = Math.atan2(p.y - s.y - EYE, hyp(dx, dz)); s.aimT = .6; s.crouch = 0; if (a.fireT <= 0) shoot(s, p.x, p.y, p.z, .03); }
      else { s.crouch = duck || !a.peek ? 1 : 0; turnTo(s, s.team ? PI : 0, dt, 3); s.pitch *= .9; }
      a.reloc -= dt; if (a.reloc <= 0) { a.reloc = rnd(25, 55); if (!tg || s.hurtT > 0) a.off = rnd(-7, 7); }
      break;
    }
    case 2: {
      if (a.st > 0) { a.st -= dt; break; }
      s.crouch = 0;
      if (tg && a.tdist < 15) meleeChase(s, tg, dt);
      else {
        s.weapon = 0; const d = follow(s, a.gx, a.gz, 5.4, dt);
        if (a.fireT <= 0 && tg && a.los && Math.random() < .4) { s.aimT = .4; shootAt(s, tg, .035); }
        if (d < 2.5) { a.state = 3; a.wx = s.x; a.home = 0; }
      }
      if (S.time > a.timer) retreat(s);
      break;
    }
    case 3: {
      s.crouch = 0; const et = a.home ? s.team : 1 - s.team;
      if (tg && a.tdist < 17) meleeChase(s, tg, dt);
      else if (tg && a.los) { s.weapon = 0; SIM.moveSoldier(s, 0, 0, 0, dt); aimAt(s, tg, dt); if (a.fireT <= 0) shootAt(s, tg, .01); }
      else { s.weapon = 0; if (follow(s, a.wx, trenchZ(et, a.wx), 3.2, dt) < 1.5) a.wx = clamp(s.x + rnd(-25, 25), -120, 120); }
      if (S.time > a.timer) { if (a.home) a.state = 1; else retreat(s); }
      break;
    }
  }
}

// ---- machine gunner ----
export function mg(m, dt) {
  const u = m.user, a = u.ai, i = m.inp; maskLogic(u, dt); a.thinkT -= dt;
  if (a.thinkT <= 0) {
    a.thinkT = .3; let best = null, bd = 1e9;
    const test = e => {
      if (e.team === m.team || !e.alive || e.hidden) return; const dx = e.x - m.x, dz = e.z - m.z, d = hyp(dx, dz);
      if (d > 230 || d >= bd || Math.abs(angd(m.base, Math.atan2(dx, dz))) > .9 || !los(m.x, m.y + .3, m.z, e.x, e.y + height(e) - .2, e.z)) return; bd = d; best = e;
    };
    grid.near(m.x, m.z, 75, test);
    if (!best) for (let k = 0; k < 8; k++) test(S.soldiers[(1 - m.team) * 100 + (Math.random() * 100 | 0)]);
    a.target = best; a.tdist = bd; a.air = null;
    if (!best) for (const p of S.planes) if (p.alive && p.team !== m.team && !p.onG && p.y < 90 && hyp(p.x - m.x, p.z - m.z) < 130 && Math.abs(angd(m.base, Math.atan2(p.x - m.x, p.z - m.z))) < .9 && los(m.x, m.y + .4, m.z, p.x, p.y, p.z)) a.air = p;
  }
  const tg = a.target && a.target.alive ? a.target : null; let wy, wp;
  if (tg) { const dx = tg.x - m.x, dz = tg.z - m.z, d = hyp(dx, dz); wy = Math.atan2(dx, dz); wp = Math.atan2(tg.y + (d > 35 ? height(tg) - .3 : height(tg) * .6) - m.y, d); }
  else if (a.air) { const p = a.air, dx = p.x - m.x, dz = p.z - m.z; wy = Math.atan2(dx, dz); wp = Math.atan2(p.y - m.y, hyp(dx, dz)); }
  if (wy !== undefined) {
    i.aimYaw = m.yaw + clamp(angd(m.yaw, wy), -2.5 * dt, 2.5 * dt); i.aimPitch = m.pitch + clamp(wp - m.pitch, -1.5 * dt, 1.5 * dt);
    a.burst -= dt; if (a.burst < -rnd(.4, 1.3)) a.burst = rnd(.8, 2.4);
    i.fire = a.burst > 0 && Math.abs(angd(m.yaw, wy)) < .05;
  } else { i.fire = false; i.aimYaw = m.base + Math.sin(S.time * .3 + m.id) * .5; i.aimPitch = 0; }
  i.reload = m.ammo < 40 && !tg;
}

// ---- tank crew ----
export function tank(k, dt) {
  const a = k.ai, i = k.inp, es = sgn(1 - k.team); a.think -= dt;
  let tx = k.home.x, tz = k.home.z, go = false;
  if (a.mode === 'wait') { for (const c in k.hp) k.hp[c] = Math.min(c === 'hull' ? 600 : c === 'engine' ? 220 : c === 'gun' ? 130 : 160, k.hp[c] + 5 * dt); }
  else if (a.mode === 'advance') { tx = k.home.x * 1.6; tz = trenchZ(1 - k.team, tx) - es * 1; go = true; if (S.time > a.until || k.hp.hull < 220 || k.hp.engine < 60) a.mode = 'return'; }
  else { go = true; }
  const d = hyp(tx - k.x, tz - k.z);
  if (go && d > 4) {
    const diff = angd(k.yaw, Math.atan2(tx - k.x, tz - k.z)); i.turn = clamp(diff * 1.5, -1, 1); i.thr = Math.abs(diff) < .5 ? 1 : .15;
    if (k.blocked) a.stuck = 2; if (a.stuck > 0) { a.stuck -= dt; i.thr = -1; i.turn = .7; }
  } else { i.thr = 0; i.turn = 0; if (a.mode === 'return') a.mode = 'wait'; }
  if (a.think <= 0) {
    a.think = .5; a.target = null; a.soft = null; let bd = 1e9;
    const arc = (x, z) => Math.abs(angd(k.yaw, Math.atan2(x - k.x, z - k.z))) < .72;
    for (const e of S.tanks) if (e.alive && e.user && e.team !== k.team) { const dd = hyp(e.x - k.x, e.z - k.z); if (dd < 130 && arc(e.x, e.z) && los(k.x, k.y + 2.6, k.z, e.x, e.y + 2.6, e.z)) a.target = { x: e.x, y: e.y + 1.3, z: e.z }; }
    if (!a.target) for (const m of S.mgs) if (m.alive && m.team !== k.team && m.user) { const dd = hyp(m.x - k.x, m.z - k.z); if (dd < 140 && dd > 14 && arc(m.x, m.z)) a.target = { x: m.x, y: m.y, z: m.z }; }
    grid.near(k.x + Math.sin(k.yaw) * 40, k.z + Math.cos(k.yaw) * 40, 55, e => { if (e.team !== k.team && e.alive && arc(e.x, e.z)) { const dd = hyp(e.x - k.x, e.z - k.z); if (dd < bd && dd > 6) { bd = dd; a.soft = e; } } });
    if (!a.target && a.soft && bd > 20 && a.mode !== 'wait') a.target = { x: a.soft.x, y: a.soft.y + .3, z: a.soft.z };
  }
  i.fire = false; i.mg = false;
  const tg = a.target || (a.soft && a.soft.alive ? { x: a.soft.x, y: a.soft.y + 1, z: a.soft.z } : null);
  if (tg) {
    const dx = tg.x - k.x, dz = tg.z - k.z, wy = Math.atan2(dx, dz), wp = Math.atan2(tg.y - k.y - 1.7, hyp(dx, dz)) - k.pitch;
    i.aimYaw = wy; i.aimPitch = wp; const al = Math.abs(angd(k.yaw + k.gunYaw, wy));
    if (a.target && al < .03 && Math.abs(k.gunPitch - clamp(wp, -.14, .3)) < .03) i.fire = true;
    if (a.soft && a.soft.alive && al < .07) i.mg = true;
  } else i.aimYaw = k.yaw;
}

// ---- pilot ----
const _d = new THREE.Vector3(), _l = new THREE.Vector3(), _f = new THREE.Vector3(), _qi = new THREE.Quaternion();
function steer(p, tx, ty, tz) {
  _d.set(tx - p.x, ty - p.y, tz - p.z); const dist = _d.length(); _d.normalize().applyQuaternion(_qi.copy(p.q).invert());
  const i = p.inp; _l.set(1, 0, 0).applyQuaternion(p.q); const bank = Math.asin(clamp(_l.y, -1, 1)); let want;
  if (_d.z < 0) { want = _d.x > 0 ? -1.1 : 1.1; i.pitch = .35; i.yaw = 0; }
  else { want = clamp(-_d.x * 2.2, -1.1, 1.1); i.pitch = clamp(_d.y * 3, -1, 1); i.yaw = clamp(_d.x * 1.2, -1, 1); }
  i.roll = clamp((want - bank) * 2.5, -1, 1);
  return dist;
}
export function plane(p, dt) {
  const a = p.ai, i = p.inp; i.fire = false; i.thrD = 0; i.bomb = false;
  if (a.mode === 'wait') { p.thr = 0; i.pitch = i.roll = i.yaw = 0; if (S.time > a.t) a.mode = 'takeoff'; return; }
  V.planeForward(p, _f);
  if (p.onG) { p.thr = 1; i.yaw = clamp(angd(Math.atan2(_f.x, _f.z), PI / 2) * 2, -1, 1); i.pitch = p.speed > 21 ? .6 : 0; i.roll = 0; a.mode = 'takeoff'; return; }
  const alt = p.y - H(clamp(p.x, -159, 159), clamp(p.z, -159, 159)); p.thr = 1; let diving = false;
  if (a.mode === 'takeoff') { const fl = hyp(_f.x, _f.z) || 1; steer(p, p.x + _f.x / fl * 150, p.y + 28, p.z + _f.z / fl * 150); if (alt > 38) { a.mode = 'patrol'; a.next = S.time + rnd(2, 10); } }
  else {
    a.dec = (a.dec || 0) - dt;
    if (a.dec <= 0 && a.mode !== 'strafe') {
      a.dec = 1.5; a.target = null;
      for (const e of S.planes) if (e.alive && e.team !== p.team && !e.onG && hyp(e.x - p.x, e.y - p.y, e.z - p.z) < 380) a.target = e;
      if (a.target) a.mode = 'dog';
      else if (a.mode === 'dog') a.mode = 'patrol';
      else if (S.time > a.next && (p.ammo > 0 || p.bombs > 0)) { a.mode = 'strafe'; a.phase = 0; a.tx = rnd(-100, 100); a.tz = trenchZ(1 - p.team, a.tx); a.ty = H(a.tx, a.tz) + 1; }
    }
    if (a.mode === 'patrol') { a.ang += dt * .22; steer(p, Math.cos(a.ang) * 130, 62, Math.sin(a.ang) * 70 + sgn(p.team) * 25); }
    else if (a.mode === 'dog') {
      const e = a.target; if (!e || !e.alive || e.onG) a.mode = 'patrol';
      else { const d0 = hyp(e.x - p.x, e.y - p.y, e.z - p.z), ld = d0 / 320; V.planeForward(e, _d); const ex = e.x + _d.x * e.speed * ld, ey = Math.max(e.y + _d.y * e.speed * ld, 25), ez = e.z + _d.z * e.speed * ld; steer(p, ex, ey, ez); _d.set(ex - p.x, ey - p.y, ez - p.z).normalize(); if (_d.dot(_f) > .997 && d0 < 240) i.fire = true; }
    } else if (a.mode === 'strafe') {
      if (a.phase === 0) { if (steer(p, a.tx, 72, a.tz + sgn(p.team) * 240) < 70) a.phase = 1; }
      else if (a.phase === 1) {
        diving = true; const hd = hyp(a.tx - p.x, a.tz - p.z); steer(p, a.tx, a.ty, a.tz);
        _d.set(a.tx - p.x, a.ty - p.y, a.tz - p.z).normalize(); if (_d.dot(_f) > .996 && hd < 240) i.fire = true;
        if (p.bombs > 0 && hd < p.speed * Math.sqrt(2 * Math.max(alt, 1) / 9.8) + 6 && hd > 8) i.bomb = true;
        if (alt < 15 || hd < 45) { a.phase = 2; a.t2 = S.time + 5; }
      } else { const fl = hyp(_f.x, _f.z) || 1; steer(p, p.x + _f.x / fl * 200, 75, p.z + _f.z / fl * 200); if (S.time > a.t2) { a.mode = 'patrol'; a.next = S.time + rnd(6, 18); } }
    }
  }
  if ((!diving && alt < 18 + Math.max(0, -p.vy) * 2.2) || alt < 9) { i.pitch = 1; _l.set(1, 0, 0).applyQuaternion(p.q); i.roll = clamp(-Math.asin(clamp(_l.y, -1, 1)) * 2.5, -1, 1); i.yaw = 0; }
  if (p.speed < 21) i.pitch = Math.min(i.pitch, -.1);
}
