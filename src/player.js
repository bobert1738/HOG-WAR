// Local human players: input devices, first-person camera, viewmodels, weapons handling, per-view HUD.
import * as THREE from 'three';
import { G, S } from './g.js';
import { PI, clamp, angd, gauss } from './util.js';
import { merge, M } from './geo.js';
import { H } from './world.js';
import { rifleGeo, baconGeo, EYE } from './soldiers.js';
import * as SIM from './sim.js';
import * as V from './vehicles.js';
import * as A from './audio.js';

// ---------------- input devices ----------------
const blank = () => ({ mx: 0, mz: 0, ldx: 0, ldy: 0, fire: false, fireP: false, aim: false, sprint: false, crouchT: false, jump: false, reload: false, interact: false, mask: false, scope: false, wsel: -1, next: false, melee: false, gren: false, pause: false, analog: false, rud: 0, thr: 0 });
const keys = new Set(), hit = new Set(); let mdx = 0, mdy = 0, mb = 0, mbP = 0, wheel = 0, kbInit = false;
function initKB() {
  if (kbInit) return; kbInit = true;
  addEventListener('keydown', e => { if (!keys.has(e.code)) hit.add(e.code); keys.add(e.code); if (G.running && ['Tab', 'Space', 'KeyF'].includes(e.code)) e.preventDefault(); });
  addEventListener('keyup', e => keys.delete(e.code));
  addEventListener('blur', () => keys.clear());
  addEventListener('mousemove', e => { if (document.pointerLockElement) { mdx += e.movementX; mdy += e.movementY; } });
  addEventListener('mousedown', e => { if (document.pointerLockElement) { mb |= 1 << e.button; mbP |= 1 << e.button; } });
  addEventListener('mouseup', e => { mb &= ~(1 << e.button); });
  addEventListener('wheel', e => { wheel += Math.sign(e.deltaY); }, { passive: true });
  addEventListener('contextmenu', e => { if (G.running) e.preventDefault(); });
}
export class KBM {
  constructor() { initKB(); this.name = 'kbm'; }
  read(I) {
    const k = c => keys.has(c), h = c => hit.has(c), s = G.set.sens * .0022;
    I.mx = (k('KeyD') ? 1 : 0) - (k('KeyA') ? 1 : 0); I.mz = (k('KeyW') ? 1 : 0) - (k('KeyS') ? 1 : 0);
    I.ldx = mdx * s; I.ldy = -mdy * s; mdx = mdy = 0;
    I.fire = !!(mb & 1); I.fireP = !!(mbP & 1); I.aim = !!(mb & 4); mbP = 0;
    I.sprint = k('ShiftLeft'); I.crouchT = h('KeyC') || h('ControlLeft'); I.jump = h('Space'); I.reload = h('KeyR'); I.interact = h('KeyE'); I.mask = h('KeyG'); I.scope = h('KeyT');
    I.wsel = h('Digit1') ? 0 : h('Digit2') ? 1 : h('Digit3') ? 2 : h('Digit4') ? 3 : -1; I.next = wheel !== 0; wheel = 0; I.melee = h('KeyF'); I.gren = h('KeyQ'); I.pause = h('Escape') || h('KeyP');
    I.analog = false; hit.clear();
  }
}
export class Pad {
  constructor(i) { this.i = i; this.prev = []; this.name = 'pad' + i; }
  read(I, dt) {
    const g = navigator.getGamepads ? navigator.getGamepads()[this.i] : null; Object.assign(I, blank()); if (!g) return;
    const ax = n => { const v = g.axes[n] || 0; return Math.abs(v) < .16 ? 0 : v; }, b = n => !!(g.buttons[n] && (g.buttons[n].pressed || g.buttons[n].value > .4)), e = n => b(n) && !this.prev[n];
    I.mx = ax(0); I.mz = -ax(1); const s = G.set.sens * 2.6 * dt; I.ldx = ax(2) * Math.abs(ax(2)) * s * 1.2; I.ldy = -ax(3) * Math.abs(ax(3)) * s * .8;
    I.fire = b(7); I.fireP = e(7); I.aim = b(6); I.sprint = b(10); I.crouchT = e(1); I.jump = e(0); I.interact = e(2); I.reload = e(2); I.next = e(3); I.gren = e(4); I.melee = e(5) || e(11); I.mask = e(12); I.scope = e(13); I.pause = e(9);
    I.analog = true; I.rud = (b(4) ? 1 : 0) - (b(5) ? 1 : 0); I.thr = -ax(3);
    this.prev = g.buttons.map((x, n) => b(n));
  }
}
export class Touch {
  constructor() {
    this.name = 'touch'; this.b = {}; this.e = {}; this.st = { id: -1, x: 0, y: 0, mx: 0, mz: 0 }; this.lk = { id: -1, x: 0, y: 0, dx: 0, dy: 0 };
    const el = this.el = document.createElement('div'); el.id = 'touch';
    el.innerHTML = '<div id="tstick"><i></i></div>' + [['fire', 'FIRE'], ['aim', 'AIM'], ['jump', 'JUMP'], ['reload', 'RLD'], ['interact', 'USE'], ['next', 'WPN'], ['mask', 'MASK'], ['crouchT', 'DUCK'], ['gren', 'GREN'], ['melee', 'STAB'], ['scope', 'SCOPE'], ['pause', 'II']].map(([k, t]) => `<b data-k="${k}">${t}</b>`).join('');
    document.body.appendChild(el);
    const knob = el.querySelector('#tstick i');
    el.addEventListener('touchstart', ev => { ev.preventDefault(); A.init(); for (const t of ev.changedTouches) { const k = t.target.dataset && t.target.dataset.k; if (k) { this.b[k] = true; this.e[k] = true; t.target.classList.add('on'); } else if (t.clientX < innerWidth * .4 && this.st.id < 0) Object.assign(this.st, { id: t.identifier, x: t.clientX, y: t.clientY }); else if (this.lk.id < 0) Object.assign(this.lk, { id: t.identifier, x: t.clientX, y: t.clientY }); } }, { passive: false });
    el.addEventListener('touchmove', ev => { ev.preventDefault(); for (const t of ev.changedTouches) { if (t.identifier === this.st.id) { this.st.mx = clamp((t.clientX - this.st.x) / 50, -1, 1); this.st.mz = clamp(-(t.clientY - this.st.y) / 50, -1, 1); knob.style.transform = `translate(${this.st.mx * 30}px,${-this.st.mz * 30}px)`; } if (t.identifier === this.lk.id) { this.lk.dx += t.clientX - this.lk.x; this.lk.dy += t.clientY - this.lk.y; this.lk.x = t.clientX; this.lk.y = t.clientY; } } }, { passive: false });
    const end = ev => { for (const t of ev.changedTouches) { const k = t.target.dataset && t.target.dataset.k; if (k) { this.b[k] = false; t.target.classList.remove('on'); } if (t.identifier === this.st.id) { this.st.id = -1; this.st.mx = this.st.mz = 0; knob.style.transform = ''; } if (t.identifier === this.lk.id) this.lk.id = -1; } };
    el.addEventListener('touchend', end); el.addEventListener('touchcancel', end);
  }
  read(I) {
    Object.assign(I, blank()); const s = G.set.sens * .006;
    I.mx = this.st.mx; I.mz = this.st.mz; I.sprint = this.st.mz > .9; I.ldx = this.lk.dx * s; I.ldy = -this.lk.dy * s; this.lk.dx = this.lk.dy = 0;
    I.fire = !!this.b.fire; I.aim = !!this.b.aim; I.fireP = !!this.e.fire;
    for (const k of ['jump', 'reload', 'interact', 'next', 'mask', 'crouchT', 'gren', 'melee', 'scope', 'pause']) I[k] = !!this.e[k];
    this.e = {}; I.analog = true; I.thr = 1; I.rud = 0;
  }
  dispose() { this.el.remove(); }
}

// ---------------- viewmodels ----------------
const cyl = (a, b, h, n = 8) => new THREE.CylinderGeometry(a, b, h, n), box = (w, h, d) => new THREE.BoxGeometry(w, h, d), sph = r => new THREE.SphereGeometry(r, 8, 6);
const PINK = [.86, .58, .55], STEEL = [.1, .1, .11], WOODC = [.3, .19, .1];
function buildVM(team, layer) {
  const J = team ? [.065, .065, .075] : [.8, .78, .7], mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .6, metalness: .15 }), root = new THREE.Group();
  const arm = (hx, hy, hz, rx, rz) => { const dx = -Math.sin(rz), dy = Math.cos(rz) * Math.cos(rx), dz = Math.cos(rz) * Math.sin(rx); return [[cyl(.036, .044, .36), M(hx + dx * .22, hy + dy * .22, hz + dz * .22, rx, 0, rz), J, .08], [sph(.042), M(hx, hy, hz), PINK]]; };
  const mk = parts => { const m = new THREE.Mesh(merge(parts), mat); m.layers.set(layer); m.frustumCulled = false; root.add(m); m.visible = false; return m; };
  const flip = M(0, 0, 0, 0, PI, 0);
  const rifle = mk([[rifleGeo(), flip, null], [box(.006, .02, .006), M(0, .075, -.86), STEEL], [box(.03, .018, .006), M(0, .068, -.02), STEEL], ...arm(.01, -.06, .03, 2.0, -.3), ...arm(-.01, -.04, -.36, 2.05, .75)]);
  const scope = mk([[cyl(.02, .02, .3, 10), M(0, .1, -.12, PI / 2, 0, 0), STEEL], [cyl(.027, .02, .05, 10), M(0, .1, -.29, PI / 2, 0, 0), STEEL], [cyl(.02, .026, .05, 10), M(0, .1, .05, PI / 2, 0, 0), STEEL], [box(.015, .04, .02), M(0, .07, -.2), STEEL], [box(.015, .04, .02), M(0, .07, -.04), STEEL]]);
  const pistol = mk([[box(.03, .035, .2), M(0, .02, -.1), STEEL, .1], [box(.028, .11, .045), M(0, -.045, -.01, .25, 0, 0), WOODC], [cyl(.008, .008, .06), M(0, .02, -.22, PI / 2, 0, 0), STEEL], ...arm(0, -.06, 0, 1.9, -.15)]);
  const gren = mk([[cyl(.013, .013, .24), M(0, 0, 0), WOODC], [cyl(.035, .035, .1, 10), M(0, .16, 0), [.2, .22, .18]], ...arm(0, -.05, 0, 1.9, -.15)]);
  const bacon = mk([[baconGeo(), M(0, 0, 0, .5, PI, 0, 1.2), null], ...arm(0, -.02, .03, 1.9, -.15)]);
  return { root, rifle, scope, pistol, gren, bacon };
}

// ---------------- player ----------------
const _v = new THREE.Vector3(), _e = new THREE.Euler(), _q = new THREE.Quaternion(), YP = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), PI);
const WN = ['RIFLE', 'PISTOL', 'GRENADE', 'BACON'];
export class Player {
  constructor(idx, team, dev) {
    Object.assign(this, { idx, team, dev, s: null, yaw: team ? PI : 0, pitch: 0, rec: 0, shake: 0, viewYaw: 0, ads: 0, scopeOn: G.set.scope, maskT: 0, stX: 0, stY: 0, kick: 0, bob: 0, spec: -1, msgT: 0, hudT: 0, coughT: 0, prompt: null, I: blank(), rect: [0, 0, 1, 1] });
    this.wp = { cur: 0, ammo: [5, 7], cd: 0, reloadT: 0, boltT: 0, swingT: 0, prev: 0, quick: false };
    this.cam = new THREE.PerspectiveCamera(74, 1, .05, G.q.far); this.cam.layers.enable(1 + idx); this.cam.rotation.order = 'YXZ';
    this.vm = buildVM(team, 1 + idx); this.cam.add(this.vm.root); G.scene.add(this.cam);
    const el = this.el = document.createElement('div'); el.className = 'pv';
    el.innerHTML = '<div class="vig"></div><div class="gasT"></div><div class="scopeO"></div><div class="maskO"><i></i></div><div class="slitO"></div><div class="fade"></div><div class="cross"></div><div class="top"></div><div class="bl"></div><div class="br"></div><div class="prompt"></div><div class="subt"></div><div class="center"></div>';
    document.getElementById('hud').appendChild(el);
    this.h = {}; for (const k of ['vig', 'gasT', 'scopeO', 'maskO', 'slitO', 'fade', 'cross', 'top', 'bl', 'br', 'prompt', 'subt', 'center']) this.h[k] = el.querySelector('.' + k);
  }
  bind(s) { if (this.s) this.s.fp = false; this.s = s; if (s) { s.fp = true; this.yaw = s.yaw; this.pitch = 0; } }
  sub(text, d) { if (!G.set.subs) return; this.h.subt.textContent = '“' + text + '”'; this.h.subt.style.opacity = clamp(1.2 - d / 110, .35, 1); this.subT = 2.6; }
  msg(text, t = 3) { this.h.center.textContent = text; this.msgT = t; }
  onRespawn() { this.wp = { cur: 0, ammo: [5, 7], cd: 0, reloadT: 0, boltT: 0, swingT: 0, prev: 0, quick: false }; this.yaw = this.team ? PI : 0; this.pitch = 0; this.maskT = 0; this.msg(''); }
  setRect(x, y, w, h) { this.rect = [x, y, w, h]; const s = this.el.style; s.left = x * 100 + '%'; s.top = y * 100 + '%'; s.width = w * 100 + '%'; s.height = h * 100 + '%'; }
  dispose() { this.el.remove(); if (this.s) this.s.fp = false; if (this.dev.dispose) this.dev.dispose(); }

  update(dt) {
    const I = this.I, s = this.s; this.dev.read(I, dt);
    if (I.pause) G.pause();
    if (G.paused) return;
    this.yaw -= I.ldx; this.pitch = clamp(this.pitch + I.ldy, -1.45, 1.45);
    if (!s) return;
    if (!s.alive) { this.ads = 0; if (s.gone || s.lives <= 0) { if (I.fireP || this.spec < 0 || !S.soldiers[this.spec].alive) this.nextSpec(); } return; }
    if (I.interact && (s.veh || this.prompt)) { const was = s.veh; G.act.interact(s); if (was && was.kind === 'plane') { this.pitch = 0; } if (!was) { this.stX = this.stY = 0; } I.reload = false; }
    if (I.mask && this.maskT <= 0) { this.maskT = 1.2; A.play('mask', s.x, s.y + 1.5, s.z); }
    if (this.maskT > 0) { this.maskT -= dt; if (this.maskT <= 0) G.act.mask(s, !s.mask); }
    if (s.inGas && !s.mask) { this.coughT -= dt; if (this.coughT <= 0) { this.coughT = 1.1 + Math.random(); A.play('cough', s.x, s.y + 1.5, s.z, 1.5); } }
    if (s.veh) { this.vehicle(s.veh, I, dt); return; }
    const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw); let wx = sy * I.mz - cy * I.mx, wz = cy * I.mz + sy * I.mx; const l = Math.hypot(wx, wz), wp = this.wp;
    if (I.crouchT) s.crouch = s.crouch ? 0 : 1;
    const aiming = I.aim && wp.cur < 2 && wp.reloadT <= 0, sprint = I.sprint && I.mz > .5 && !aiming;
    if (sprint) s.crouch = 0;
    const sp = l > .05 ? (s.crouch ? 1.9 : aiming ? 2.2 : sprint ? 6.2 : 3.9) * Math.min(1, l) : 0;
    if (I.jump && s.onG) { s.vy = 4.7; s.onG = false; s.crouch = 0; }
    SIM.moveSoldier(s, l > .05 ? wx / l : 0, l > .05 ? wz / l : 0, sp, dt);
    s.yaw = this.yaw; s.pitch = this.pitch; s.weapon = wp.cur; if (aiming || wp.cd > 0) s.aimT = .3;
    this.ads += ((aiming ? 1 : 0) - this.ads) * Math.min(1, dt * 12); this.sprint = sprint;
    this.weapons(I, dt, sp);
  }
  nextSpec() { for (let k = 1; k <= 100; k++) { const i = this.team * 100 + ((Math.max(0, this.spec) % 100) + k) % 100; if (S.soldiers[i].alive && !S.soldiers[i].hidden) { this.spec = i; return; } } }
  eye(o) { const s = this.s; return o.set(s.x, s.y + EYE - .5 * s.cr, s.z); }
  shoot(w, moving) {
    const s = this.s; let sg = w ? .014 : .006; if (this.ads < .5) sg *= 3; if (moving > .5) sg *= 2; if (w === 0 && this.scopeOn && this.ads > .8) sg = .0006; if (s.mask) sg *= 1.3;
    const yw = this.yaw + gauss() * sg, pt = this.pitch + this.rec + gauss() * sg, cp = Math.cos(pt), dx = Math.sin(yw) * cp, dy = Math.sin(pt), dz = Math.cos(yw) * cp;
    G.act.fire(s, w, s.x + dx * .3, s.y + EYE - .5 * s.cr, s.z + dz * .3, dx, dy, dz); this.kick = 1; this.shake = Math.max(this.shake, w ? .08 : .16);
  }
  throwG() { const s = this.s, wp = this.wp, cp = Math.cos(this.pitch), dx = Math.sin(this.yaw) * cp, dy = Math.sin(this.pitch), dz = Math.cos(this.yaw) * cp; G.act.grenade(s, s.x + dx * .5, s.y + EYE, s.z + dz * .5, dx * 16, dy * 16 + 3.5, dz * 16); wp.cd = .9; }
  weapons(I, dt, sp) {
    const wp = this.wp, s = this.s; wp.cd -= dt; if (wp.boltT > 0) wp.boltT -= dt;
    if (wp.swingT > 0) { const b = wp.swingT; wp.swingT -= dt; if (b > .3 && wp.swingT <= .3) G.act.melee(s); if (wp.swingT <= 0 && wp.quick) { wp.cur = wp.prev; wp.quick = false; } }
    if (wp.reloadT > 0) { wp.reloadT -= dt; if (wp.reloadT <= 0) wp.ammo[wp.cur] = wp.cur ? 7 : 5; return; }
    if (I.wsel >= 0 && I.wsel !== wp.cur && wp.swingT <= 0) { wp.cur = I.wsel; wp.cd = .35; }
    if (I.next && wp.swingT <= 0) { wp.cur = (wp.cur + 1) % 4; wp.cd = .35; }
    if (I.scope) this.scopeOn = !this.scopeOn;
    const swing = () => { wp.swingT = .45; s.swT = .45; wp.cd = .6; };
    if (I.melee && wp.swingT <= 0 && wp.cd <= 0) { if (wp.cur !== 3) { wp.prev = wp.cur; wp.quick = true; wp.cur = 3; } swing(); }
    if (I.gren && wp.cd <= 0 && s.gren > 0) this.throwG();
    const c = wp.cur, reload = () => { wp.reloadT = c ? 1.7 : 2.6; A.play('reload', s.x, s.y + 1.4, s.z); };
    if (I.reload && c < 2 && wp.ammo[c] < (c ? 7 : 5)) { reload(); return; }
    if (!I.fireP || wp.cd > 0) return;
    if (c === 0) { if (wp.ammo[0] > 0) { this.shoot(0, sp); wp.ammo[0]--; wp.cd = wp.boltT = 1.15; this.rec += .07; setTimeout(() => A.play('bolt', s.x, s.y + 1.4, s.z), 180); } else reload(); }
    else if (c === 1) { if (wp.ammo[1] > 0) { this.shoot(1, sp); wp.ammo[1]--; wp.cd = .2; this.rec += .04; } else reload(); }
    else if (c === 2) { if (s.gren > 0) this.throwG(); }
    else if (wp.swingT <= 0) swing();
  }
  vehicle(v, I, dt) {
    const i = v.inp;
    if (v.kind === 'mg') {
      this.yaw = v.base + clamp(angd(v.base, this.yaw), -.95, .95); this.pitch = clamp(this.pitch, -.3, .45);
      i.aimYaw = this.yaw; i.aimPitch = this.pitch; i.fire = I.fire; i.reload = I.reload; if (G.isClient) { v.yaw = this.yaw; v.pitch = this.pitch; }
      if (I.fire && v.ammo > 0 && !v.over && v.reloadT <= 0) this.shake = Math.max(this.shake, .1);
    } else if (v.kind === 'tank') {
      this.yaw = v.yaw + clamp(angd(v.yaw, this.yaw), -.8, .8); this.pitch = clamp(this.pitch, -.14, .3);
      i.thr = I.mz; i.turn = -I.mx; i.aimYaw = this.yaw; i.aimPitch = this.pitch; i.fire = I.fire; i.mg = I.aim;
    } else {
      if (I.analog) { this.stX = I.mx; this.stY = -I.mz * (G.set.invertFly ? -1 : 1); i.yaw = I.rud; i.thrD = I.thr; }
      else { const k = G.set.invertFly ? -1 : 1; this.stX = clamp(this.stX + I.ldx * 2.4, -1, 1); this.stY = clamp(this.stY + I.ldy * 2.4 * k, -1, 1); const d = Math.max(0, 1 - 1.6 * dt); this.stX *= d; this.stY *= d; i.yaw = -I.mx; i.thrD = I.mz; }
      i.roll = this.stX; i.pitch = this.stY; i.fire = I.fire; if (I.jump) i.bomb = true;
      V.planeForward(v, _v); this.yaw = Math.atan2(_v.x, _v.z);
    }
  }

  // camera, viewmodel and HUD — called after the simulation step
  post(dt, t) {
    const cam = this.cam, h = this.h; let s = this.s;
    this.shake = Math.max(0, this.shake - dt * 2.4); this.rec *= Math.exp(-7 * dt); this.kick = Math.max(0, this.kick - dt * 7);
    const sh = this.shake, jx = (Math.random() - .5) * sh * .1, jy = (Math.random() - .5) * sh * .1;
    let fov = 74, mode = 'foot', dead = false, vyaw = this.yaw;
    if (!s) { cam.position.set(Math.sin(t * .05) * 60, 26, Math.cos(t * .05) * 60); cam.lookAt(0, 0, 0); mode = 'none'; }
    else {
      if ((!s.alive && (s.gone || s.lives <= 0)) && this.spec >= 0) { s = S.soldiers[this.spec]; mode = 'spec'; }
      const v = s.veh;
      if (!s.alive) { dead = true; cam.position.set(s.x, Math.max(s.y, H(s.x, s.z)) + .32, s.z); cam.rotation.set(.25, this.yaw + PI, Math.min(1, s.deadT * 2.5) * (s.fall > 0 ? 1.1 : -1.1)); }
      else if (v && v.kind === 'mg') { const yw = mode === 'spec' ? v.yaw : this.yaw, pt = mode === 'spec' ? v.pitch : this.pitch; cam.position.set(v.x - Math.sin(yw) * .6 + jx, v.y + .34 + jy, v.z - Math.cos(yw) * .6); cam.rotation.set(pt, yw + PI, 0); mode = 'mg'; vyaw = yw; }
      else if (v && v.kind === 'tank') { vyaw = v.yaw + v.gunYaw; cam.position.copy(_v.set(0, 1.98, 2.75).applyEuler(_e.set(-v.pitch, v.yaw, v.roll, 'YXZ'))); cam.position.x += v.x + jx; cam.position.y += v.y + jy; cam.position.z += v.z; cam.rotation.set(v.gunPitch + v.pitch, vyaw + PI, v.roll * .6); mode = 'tank'; fov = 60; }
      else if (v && v.kind === 'plane') { cam.position.copy(_v.set(0, .98, -.78).applyQuaternion(v.q)).add(v.pos); cam.position.x += jx; cam.position.y += jy; cam.quaternion.copy(v.q).multiply(YP); mode = 'plane'; fov = 80; if (v.speed < V.STALL + 2 && !v.onG) this.shake = Math.max(this.shake, .25); }
      else {
        const yw = mode === 'spec' ? s.yaw : this.yaw, pt = mode === 'spec' ? s.pitch : this.pitch + this.rec; vyaw = yw;
        this.bob += s.spd * dt * 2.2; const bb = Math.sin(this.bob) * .025 * Math.min(1, s.spd / 4);
        cam.position.set(s.x + jx, s.y + EYE - .5 * s.cr + bb + jy, s.z); cam.rotation.set(pt, yw + PI, 0);
        if (mode !== 'spec') { const scoped = this.scopeOn && this.wp.cur === 0; fov = 74 - this.ads * (scoped ? 58 : 20) + (this.sprint ? 5 : 0); }
      }
    }
    this.viewYaw = vyaw;
    if (Math.abs(cam.fov - fov) > .05) { cam.fov += (fov - cam.fov) * Math.min(1, dt * 14); cam.updateProjectionMatrix(); }
    // viewmodel
    const vm = this.vm, wp = this.wp, foot = mode === 'foot' && !dead, scoped = foot && this.scopeOn && wp.cur === 0 && this.ads > .85;
    vm.rifle.visible = foot && wp.cur === 0 && !scoped; vm.scope.visible = vm.rifle.visible && this.scopeOn; vm.pistol.visible = foot && wp.cur === 1; vm.gren.visible = foot && wp.cur === 2 && this.s.gren > 0; vm.bacon.visible = foot && wp.cur === 3;
    if (foot) {
      const a = this.ads, r = vm.root, sp = this.s.spd, bx = Math.cos(this.bob * .5) * .006 * Math.min(1, sp / 3) * (1 - a), by = Math.sin(this.bob) * .006 * Math.min(1, sp / 3) * (1 - a);
      let x = .19 * (1 - a) + bx, y = -.2 + (.2 - (this.scopeOn && wp.cur === 0 ? .1 : .077)) * a + by, z = -.38 + .13 * a + this.kick * .05, rx = this.kick * .06, rz = 0, ry = 0;
      if (wp.cur === 1) { x = .14 * (1 - a) + bx; y = -.15 + .11 * a + by; z = -.4 + this.kick * .04; }
      if (wp.cur === 2) { x = .2; y = -.2; z = -.4; }
      if (wp.cur === 3) { const k = wp.swingT > 0 ? Math.sin((1 - wp.swingT / .45) * PI) : 0; x = .2 - k * .12; y = -.17 + k * .05; z = -.4 - k * .35; rx = -k * .5; }
      if (wp.boltT > 0 && wp.cur === 0) { const k = 1 - wp.boltT / 1.15; if (k > .12 && k < .8) { const u = Math.sin((k - .12) / .68 * PI); rz = -u * .4; z += u * .04; y -= u * .02 * (1 - a); } }
      if (wp.reloadT > 0) { const k = Math.sin((1 - wp.reloadT / (wp.cur ? 1.7 : 2.6)) * PI); y -= k * .2; rx += k * .7; }
      if (this.maskT > 0) y -= Math.sin((1 - this.maskT / 1.2) * PI) * .3;
      if (this.sprint) { y -= .04; ry = .35; rx -= .15; }
      r.position.set(x, y, z); r.rotation.set(rx, ry, rz);
    }
    // HUD (throttled)
    if (this.subT > 0) { this.subT -= dt; if (this.subT <= 0) h.subt.textContent = ''; }
    if (this.msgT > 0) { this.msgT -= dt; if (this.msgT <= 0) h.center.textContent = ''; }
    const me = this.s;
    h.scopeO.style.display = scoped ? 'block' : 'none'; h.maskO.style.display = me && me.mask && me.alive && mode !== 'spec' ? 'block' : 'none'; h.slitO.style.display = mode === 'tank' ? 'block' : 'none';
    h.cross.style.display = (foot && !scoped && this.ads < .5) || mode === 'mg' || mode === 'plane' ? 'block' : 'none';
    if (me) { h.vig.style.opacity = me.alive ? clamp((me.hurtT > 0 ? .5 : 0) + (1 - me.hp / 100) * .55, 0, .9) : .9; h.gasT.style.opacity = me.alive && me.inGas ? (me.mask ? .18 : .5) : 0; h.fade.style.opacity = dead ? clamp(me.deadT / 5, 0, .85) : 0; }
    if ((this.hudT -= dt) > 0) return; this.hudT = .15;
    const c = S.count; h.top.innerHTML = `<span class="r">RED ${c[0].n}</span> <small>+${c[0].res}</small> <em>│</em> <span class="b">BLUE ${c[1].n}</span> <small>+${c[1].res}</small>`;
    if (!me) return;
    h.bl.innerHTML = `<div class="hp"><i style="width:${Math.max(0, me.hp)}%"></i></div>LIVES ${me.lives}`;
    const v = me.veh; let br = '';
    if (!me.alive) br = '';
    else if (!v) br = WN[wp.cur] + ' ' + (wp.cur < 2 ? (wp.reloadT > 0 ? 'RELOADING' : wp.ammo[wp.cur] + ' / ' + (wp.cur ? 7 : 5)) : wp.cur === 2 ? '×' + me.gren : '') + (wp.cur === 0 ? (this.scopeOn ? ' · SCOPE' : ' · IRON') : '');
    else if (v.kind === 'mg') br = `BELT ${v.reloadT > 0 ? 'RELOADING' : v.ammo} · HEAT ${v.over ? 'OVERHEATED' : Math.round(v.heat) + '%'}`;
    else if (v.kind === 'tank') { const p = (k, m) => Math.round(v.hp[k] / m * 100); br = `HULL ${p('hull', 600)} · TRK ${p('trackL', 160)}/${p('trackR', 160)} · ENG ${p('engine', 220)} · GUN ${v.hp.gun > 0 ? (v.reloadT > 0 ? 'LOADING' : 'READY') : 'OUT'}`; }
    else br = `ALT ${Math.round(v.y)} · SPD ${Math.round(v.speed * 3.6)} · THR ${Math.round(v.thr * 100)} · BOMBS ${v.bombs} · MG ${v.ammo}${v.speed < V.STALL + 2 && !v.onG ? ' · STALL' : ''}${v.engDead ? ' · ENGINE DEAD' : ''}`;
    h.br.textContent = br;
    this.prompt = null; let pr = '';
    if (me.alive && !v) { const nv = V.nearVehicle(me); if (nv && !(nv.user && nv.user.ctrl !== 0)) { this.prompt = nv; pr = (this.dev.name === 'kbm' ? '[E] ' : this.dev.name === 'touch' ? '[USE] ' : '[X] ') + (nv.kind === 'mg' ? 'Man machine gun' : nv.kind === 'tank' ? 'Board tank' : 'Board biplane'); } }
    else if (me.alive && v && (v.kind !== 'plane' || (v.onG && v.speed < 4))) pr = (this.dev.name === 'kbm' ? '[E] ' : '') + 'Dismount';
    h.prompt.textContent = pr;
    if (!me.alive && !this.msgT) this.msg(me.lives > 0 ? `KILLED — ${me.lives} ${me.lives === 1 ? 'life' : 'lives'} left` : 'ELIMINATED — spectating', 5);
  }
}
