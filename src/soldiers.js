// 200 pig soldiers: data, spatial grid, instanced rendering with procedural animation + corpse pool.
import * as THREE from 'three';
import { G, S } from './g.js';
import { PI, clamp, lerp } from './util.js';
import { merge, M } from './geo.js';
import { W, H } from './world.js';

export const EYE = 1.62, TALL = 1.78, LOW = 1.2;
export const height = s => s.crouch ? LOW : TALL;
export const eyeY = s => s.y + EYE - .5 * s.cr;

export function mkSoldier(id) {
  const team = id < 100 ? 0 : 1;
  return {
    id, team, x: 0, y: 0, z: 0, vy: 0, yaw: team ? PI : 0, pitch: 0, hp: 100, lives: 10, alive: true, deadT: 0, gone: false,
    crouch: 0, cr: 0, weapon: 0, ctrl: 0, pidx: -1, veh: null, hidden: false, mask: false, inGas: false, gren: 2, spd: 0, ph: Math.random() * 6,
    aimT: 0, swT: 0, fp: false, onG: true, dvx: 0, dvy: 0, dvz: 0, spin: 0, spinV: 0, fall: 1, rag: [0, 0, 0, 0], kills: 0, role: 0, slot: -1, inp: null, name: '',
    ai: { state: 0, route: null, ri: 0, target: null, los: false, thinkT: Math.random() * .5, fireT: 1 + Math.random() * 3, duckT: 0, shots: 0, peek: false, peekT: 0, gx: 0, gz: 0, timer: 0, maskT: 0, maskWant: false, alert: 0, mg: null, burst: 0, air: null, reloc: 20 + Math.random() * 30, st: 0 }
  };
}

// ---- spatial grid (10 m cells) ----
const GC = 10, cells = new Map();
export const grid = {
  rebuild() {
    for (const a of cells.values()) a.length = 0;
    for (const s of S.soldiers) {
      if (!s.alive || s.hidden) continue;
      const k = ((s.x + 400) / GC | 0) * 128 + ((s.z + 400) / GC | 0); let a = cells.get(k); if (!a) cells.set(k, a = []); a.push(s);
    }
  },
  near(x, z, r, cb) {
    const a0 = (x - r + 400) / GC | 0, a1 = (x + r + 400) / GC | 0, b0 = (z - r + 400) / GC | 0, b1 = (z + r + 400) / GC | 0, r2 = r * r;
    for (let i = a0; i <= a1; i++) for (let j = b0; j <= b1; j++) {
      const a = cells.get(i * 128 + j); if (!a) continue;
      for (let k = 0; k < a.length; k++) { const s = a[k], dx = s.x - x, dz = s.z - z; if (dx * dx + dz * dz <= r2) cb(s); }
    }
  }
};

// ---- geometry ----
const PINK = [.86, .58, .55], PINKD = [.72, .43, .42], HOOF = [.16, .12, .1], LEATHER = [.2, .13, .08], EYEC = [.02, .02, .02], STEEL = [.11, .11, .12], WOODC = [.3, .19, .1];
const JACKET = [[.8, .78, .7], [.065, .065, .075]], BAND = [[.62, .04, .04], [.06, .14, .6]];
const sph = (r, a = 12, b = 9) => new THREE.SphereGeometry(r, a, b), cyl = (a, b, h, n = 10) => new THREE.CylinderGeometry(a, b, h, n), box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
export function pigParts(team) {
  const J = JACKET[team], torso = merge([
    [sph(.27), M(0, .02, 0, 0, 0, 0, 1, .85, .92), PINK, .07], [cyl(.245, .3, .5, 12), M(0, .3, 0), J, .09], [sph(.3, 12, 8), M(0, .53, 0, 0, 0, 0, 1, .42, .78), J, .09],
    [cyl(.12, .15, .08), M(0, .6, 0), J], [cyl(.307, .307, .06, 12), M(0, .12, 0), LEATHER],
    [box(.05, .62, .02), M(0, .34, .275, 0, 0, .55), LEATHER], [box(.05, .62, .02), M(0, .34, .275, 0, 0, -.55), LEATHER], [box(.05, .62, .02), M(0, .34, -.26, 0, 0, .55), LEATHER], [box(.05, .62, .02), M(0, .34, -.26, 0, 0, -.55), LEATHER],
    [box(.1, .11, .06), M(.14, .13, .3), LEATHER], [box(.1, .11, .06), M(-.14, .13, .3), LEATHER], [new THREE.TorusGeometry(.05, .016, 6, 10), M(0, .03, -.28, 0, PI / 2, 0), PINK]]);
  const head = merge([
    [cyl(.1, .12, .1), M(0, .02, 0), PINK], [sph(.2, 14, 12), M(0, .2, .03, 0, 0, 0, 1, .95, 1.08), PINK, .06], [sph(.15, 10, 8), M(0, .1, .1, 0, 0, 0, 1.1, .7, 1), PINK, .05],
    [cyl(.08, .095, .15, 12), M(0, .16, .27, PI / 2, 0, 0), PINKD], [sph(.02, 6, 5), M(.035, .165, .347), [.3, .12, .12]], [sph(.02, 6, 5), M(-.035, .165, .347), [.3, .12, .12]],
    [new THREE.ConeGeometry(.075, .17, 6), M(.14, .37, -.02, -.2, 0, -.5), PINKD], [new THREE.ConeGeometry(.075, .17, 6), M(-.14, .37, -.02, -.2, 0, .5), PINKD],
    [sph(.024, 6, 5), M(.09, .25, .19), EYEC], [sph(.024, 6, 5), M(-.09, .25, .19), EYEC]]);
  const arm = merge([[cyl(.078, .066, .44, 8), M(0, -.22, 0), J, .09], [cyl(.084, .084, .06, 8), M(0, -.12, 0), BAND[team]], [sph(.062, 8, 6), M(0, -.48, 0), PINK], [box(.07, .05, .07), M(0, -.53, 0), HOOF]]);
  const leg = merge([[cyl(.11, .08, .46, 8), M(0, -.23, 0), PINK, .07], [cyl(.075, .05, .36, 8), M(0, -.62, 0), PINK, .07], [box(.1, .07, .15), M(0, -.82, .03), HOOF]]);
  return { torso, head, arm, leg };
}
export function rifleGeo() {
  return merge([[box(.045, .1, .36), M(0, -.03, -.14), WOODC, .1], [box(.04, .055, .62), M(0, .01, .36), WOODC, .1], [cyl(.013, .013, .8, 6), M(0, .035, .5, PI / 2, 0, 0), STEEL],
  [box(.04, .05, .16), M(0, .035, .05), STEEL], [cyl(.012, .012, .07, 6), M(-.04, .04, .02, 0, 0, PI / 2), STEEL], [box(.012, .03, .012), M(0, .065, .88), STEEL]]);
}
export function baconGeo() {
  const g = new THREE.BoxGeometry(.014, .08, .5, 1, 4, 12).toNonIndexed(); g.translate(0, 0, .25);
  const P = g.attributes.position, c = new Float32Array(P.count * 3);
  for (let i = 0; i < P.count; i++) {
    const z = P.getZ(i), y0 = P.getY(i), k = 1 - clamp((z - .34) / .16, 0, 1);
    P.setX(i, P.getX(i) + Math.sin(z * 24) * .012); P.setY(i, y0 * k);
    const fat = Math.abs(y0) < .011 || Math.abs(Math.abs(y0) - .03) < .006, col = fat ? [.86, .72, .56] : [.5, .11, .09];
    c[i * 3] = col[0]; c[i * 3 + 1] = col[1]; c[i * 3 + 2] = col[2];
  }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3)); g.computeVertexNormals();
  return merge([[g, null, null], [box(.03, .09, .1), M(0, 0, -.04), LEATHER]]);
}
function maskGeo() {
  const R = [.15, .15, .12];
  return merge([[sph(.21, 10, 8), M(0, .2, .04, 0, 0, 0, 1.03, .92, 1.1), R, .05], [cyl(.1, .11, .17, 10), M(0, .16, .27, PI / 2, 0, 0), R], [cyl(.06, .06, .1, 10), M(0, .13, .39, PI / 2, 0, 0), [.22, .24, .18]],
  [cyl(.05, .05, .03, 10), M(.09, .25, .215, PI / 2, 0, 0), [.04, .06, .07]], [cyl(.05, .05, .03, 10), M(-.09, .25, .215, PI / 2, 0, 0), [.04, .06, .07]]]);
}

// ---- rendering ----
let T, rifleM, baconM, maskM, corpseM, corpseN;
const B = new THREE.Matrix4(), L = new THREE.Matrix4(), O = new THREE.Matrix4(), E = new THREE.Euler(), ZERO = new THREE.Matrix4().makeScale(0, 0, 0), CL = new THREE.Color();
export function initRender(scene) {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .72, metalness: .03 });
  const im = (g, n) => { const m = new THREE.InstancedMesh(g, mat, n); m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; for (let i = 0; i < n; i++) m.setMatrixAt(i, ZERO); scene.add(m); return m; };
  T = [0, 1].map(t => { const p = pigParts(t); const o = { torso: im(p.torso, 100), head: im(p.head, 100), aL: im(p.arm, 100), aR: im(p.arm, 100), lL: im(p.leg, 100), lR: im(p.leg, 100) }; for (let i = 0; i < 100; i++) o.torso.setColorAt(i, CL.setRGB(1, 1, 1)); return o; });
  rifleM = im(rifleGeo(), 200); baconM = im(baconGeo(), 200); maskM = im(maskGeo(), 200);
  corpseN = [0, 0];
  corpseM = [0, 1].map(t => {
    const p = pigParts(t);
    const g = merge([[p.torso, M(0, .2, 0, PI / 2, 0, 0), null], [p.head, M(0, .19, .6, PI / 2, 0, .5), null], [p.arm, M(.3, .15, .5, 0, -.6, PI / 2), null], [p.arm, M(-.3, .15, .5, 0, .6, -PI / 2), null], [p.leg, M(.13, .14, 0, PI / 2, 0, .15), null], [p.leg, M(-.13, .14, 0, PI / 2, 0, -.2), null]]);
    const m = im(g, 90); m.castShadow = false; return m;
  });
}
function setP(mesh, i, ox, oy, oz, rx, ry, rz) {
  L.makeRotationFromEuler(E.set(rx, ry, rz, 'XYZ')); const e = L.elements; e[12] = ox; e[13] = oy; e[14] = oz;
  O.multiplyMatrices(B, L); mesh.setMatrixAt(i, O);
}
function zero(t, i, gi) { t.torso.setMatrixAt(i, ZERO); t.head.setMatrixAt(i, ZERO); t.aL.setMatrixAt(i, ZERO); t.aR.setMatrixAt(i, ZERO); t.lL.setMatrixAt(i, ZERO); t.lR.setMatrixAt(i, ZERO); rifleM.setMatrixAt(gi, ZERO); baconM.setMatrixAt(gi, ZERO); maskM.setMatrixAt(gi, ZERO); }
export function addCorpse(team, x, z, yaw) {
  const m = corpseM[team], i = corpseN[team]++ % 90;
  B.makeRotationY(yaw + Math.random() * .6).setPosition(x, H(x, z) - .02, z); m.setMatrixAt(i, B); m.instanceMatrix.needsUpdate = true;
}
export function render(dt) {
  if (!T) return;
  const cams = G.locals, fr = G.frame;
  for (const s of S.soldiers) {
    const t = T[s.team], i = s.id % 100, gi = s.id;
    if (s.gone || s.hidden || (s.fp && cams.length === 1)) { zero(t, i, gi); continue; }
    if (cams.length) { let far = true; for (const P of cams) { const dx = P.cam.position.x - s.x, dz = P.cam.position.z - s.z; if (dx * dx + dz * dz < 12000) far = false; } if (far && (fr + i) % 3) continue; }
    s.cr += ((s.crouch ? 1 : 0) - s.cr) * Math.min(1, dt * 9);
    const c = s.cr;
    if (!s.alive) {
      const f = Math.min(1, s.deadT / .45), ff = f * f * (3 - 2 * f), hip = lerp(.86 - .4 * c, .2, ff);
      B.makeRotationFromEuler(E.set(s.fall * ff * 1.5 + s.spin, s.yaw, s.rag[0] * .2 * ff, 'YXZ')).setPosition(s.x, s.y + hip, s.z);
      setP(t.torso, i, 0, 0, 0, 0, 0, 0); setP(t.head, i, 0, .58, .02, s.rag[1] * .5 * ff, s.rag[0] * .6 * ff, 0);
      setP(t.aL, i, .3, .5, 0, -1 + s.rag[0] * 1.4 * ff, 0, .9 * ff); setP(t.aR, i, -.3, .5, 0, -1 + s.rag[1] * 1.4 * ff, 0, -.9 * ff);
      setP(t.lL, i, .13, 0, 0, s.rag[2] * .7 * ff, 0, .25 * ff); setP(t.lR, i, -.13, 0, 0, s.rag[3] * .7 * ff, 0, -.25 * ff);
      rifleM.setMatrixAt(gi, ZERO); baconM.setMatrixAt(gi, ZERO);
      if (s.mask) setP(maskM, gi, 0, .58, .02, s.rag[1] * .5 * ff, s.rag[0] * .6 * ff, 0); else maskM.setMatrixAt(gi, ZERO);
      continue;
    }
    s.ph += s.spd * dt * 2.4; s.aimT -= dt; if (s.swT > 0) s.swT -= dt;
    const mg = s.veh && s.veh.kind === 'mg', sw = Math.sin(s.ph) * Math.min(1, s.spd / 2.5) * .75, hip = .86 - .4 * c, lean = (s.spd > 4.5 ? .3 : s.spd > 1 ? .1 : 0) + c * .2;
    B.makeRotationFromEuler(E.set(lean, s.yaw, 0, 'YXZ')).setPosition(s.x, s.y + hip + Math.abs(Math.sin(s.ph)) * .03 * Math.min(1, s.spd), s.z);
    setP(t.torso, i, 0, 0, 0, 0, 0, 0);
    const hp = -s.pitch * .7 - lean; setP(t.head, i, 0, .58, .02, hp, 0, 0);
    const aim = s.aimT > 0 || mg, p = clamp(s.pitch, -1, 1);
    if (s.weapon === 3 && !mg) {
      const k = s.swT > 0 ? 1 - s.swT / .45 : 0, rx = -2.3 + Math.sin(k * PI) * 1.5;
      setP(t.aR, i, -.3, .5, 0, rx, 0, -.15); setP(t.aL, i, .3, .5, 0, -.6 - sw * .4, 0, .2);
      setP(baconM, gi, -.33, .5 + .5 * Math.cos(rx + PI) * -1 * 0 - .5 * Math.cos(rx), -.5 * Math.sin(rx), rx + PI / 2 + .2, 0, 0); rifleM.setMatrixAt(gi, ZERO);
    } else {
      if (aim) { setP(t.aR, i, -.3, .5, 0, -1.45 - p, 0, -.3); setP(t.aL, i, .3, .5, 0, -1.25 - p, 0, .55); }
      else { setP(t.aR, i, -.3, .5, 0, -.9 + sw * .25, 0, -.2); setP(t.aL, i, .3, .5, 0, -1.15 - sw * .2, 0, .5); }
      if (mg || s.weapon > 1) rifleM.setMatrixAt(gi, ZERO);
      else if (aim) setP(rifleM, gi, -.14, .46, .3, -p - lean, 0, 0); else setP(rifleM, gi, -.1, .3, .3, -.55, .5, 0);
      baconM.setMatrixAt(gi, ZERO);
    }
    setP(t.lL, i, .13, 0, 0, sw - c * 1.15, 0, .04); setP(t.lR, i, -.13, 0, 0, -sw - c * 1.15, 0, -.04);
    if (s.mask) setP(maskM, gi, 0, .58, .02, hp, 0, 0); else maskM.setMatrixAt(gi, ZERO);
    if ((fr + i) % 20 === 0) { const d = 1 - s.hp / 100; t.torso.setColorAt(i, CL.setRGB(1 - d * .45, 1 - d * .75, 1 - d * .78)); t.torso.instanceColor.needsUpdate = true; }
  }
  for (const t of T) for (const k in t) t[k].instanceMatrix.needsUpdate = true;
  rifleM.instanceMatrix.needsUpdate = baconM.instanceMatrix.needsUpdate = maskM.instanceMatrix.needsUpdate = true;
}
// Split-screen: hide a player's own body for their own view only.
const saved = new Float32Array(16 * 9);
export function hideOwn(s, hide) {
  if (!T || !s) return;
  const t = T[s.team], i = s.id % 100, list = [[t.torso, i], [t.head, i], [t.aL, i], [t.aR, i], [t.lL, i], [t.lR, i], [rifleM, s.id], [baconM, s.id], [maskM, s.id]];
  list.forEach(([m, k], n) => {
    const a = m.instanceMatrix.array;
    if (hide) { for (let j = 0; j < 16; j++) { saved[n * 16 + j] = a[k * 16 + j]; a[k * 16 + j] = 0; } }
    else for (let j = 0; j < 16; j++) a[k * 16 + j] = saved[n * 16 + j];
    m.instanceMatrix.needsUpdate = true;
  });
}
