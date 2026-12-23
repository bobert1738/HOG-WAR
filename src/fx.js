// Visual effects: pooled particles, tracers, debris, flashes, rain, gas, projectiles.
import * as THREE from 'three';
import { G, S } from './g.js';
import { rnd } from './util.js';
import { H, stain } from './world.js';

class PS {
  constructor(max, add) {
    this.max = max; this.n = 0; this.add = add;
    this.pos = new Float32Array(max * 3); this.col = new Float32Array(max * 4); this.size = new Float32Array(max);
    this.vel = new Float32Array(max * 3); this.life = new Float32Array(max); this.ml = new Float32Array(max); this.grow = new Float32Array(max); this.grav = new Float32Array(max); this.a0 = new Float32Array(max); this.drag = new Float32Array(max);
    const g = this.g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('size', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    this.mat = new THREE.ShaderMaterial({
      uniforms: { scale: { value: 600 }, fogColor: { value: new THREE.Color() }, fogDensity: { value: .004 }, add: { value: add ? 1 : 0 } },
      vertexShader: 'uniform float scale; attribute vec4 color; attribute float size; varying vec4 vC; varying float vF; void main(){ vC=color; vec4 mv=modelViewMatrix*vec4(position,1.); gl_Position=projectionMatrix*mv; gl_PointSize=min(size*scale/max(-mv.z,.1),900.); vF=-mv.z; }',
      fragmentShader: 'uniform vec3 fogColor; uniform float fogDensity; uniform float add; varying vec4 vC; varying float vF; void main(){ float d=length(gl_PointCoord-.5); float a=smoothstep(.5,.1,d)*vC.a; float f=1.-exp(-fogDensity*fogDensity*vF*vF); gl_FragColor=vec4(mix(vC.rgb,fogColor,f*(1.-add)),a*(1.-f*add));\n#include <colorspace_fragment>\n}',
      transparent: true, depthWrite: false, blending: add ? THREE.AdditiveBlending : THREE.NormalBlending
    });
    this.pts = new THREE.Points(g, this.mat); this.pts.frustumCulled = false; this.pts.renderOrder = add ? 3 : 2;
  }
  put(x, y, z, vx, vy, vz, life, size, grow, grav, r, g, b, a, drag = 0) {
    let i = this.n; if (i >= this.max) i = Math.random() * this.max | 0; else this.n++;
    const p = this.pos, v = this.vel, c = this.col;
    p[i * 3] = x; p[i * 3 + 1] = y; p[i * 3 + 2] = z; v[i * 3] = vx; v[i * 3 + 1] = vy; v[i * 3 + 2] = vz;
    c[i * 4] = r; c[i * 4 + 1] = g; c[i * 4 + 2] = b; c[i * 4 + 3] = 0; this.a0[i] = a;
    this.life[i] = this.ml[i] = life; this.size[i] = size; this.grow[i] = grow; this.grav[i] = grav; this.drag[i] = drag;
  }
  update(dt) {
    let n = this.n; const p = this.pos, v = this.vel, c = this.col, L = this.life;
    for (let i = 0; i < n;) {
      L[i] -= dt;
      if (L[i] > 0 && this.grav[i] > 5 && v[i * 3 + 1] < 0 && p[i * 3 + 1] < H(p[i * 3], p[i * 3 + 2])) L[i] = 0;
      if (L[i] <= 0) {
        n--; p[i * 3] = p[n * 3]; p[i * 3 + 1] = p[n * 3 + 1]; p[i * 3 + 2] = p[n * 3 + 2]; v[i * 3] = v[n * 3]; v[i * 3 + 1] = v[n * 3 + 1]; v[i * 3 + 2] = v[n * 3 + 2];
        c[i * 4] = c[n * 4]; c[i * 4 + 1] = c[n * 4 + 1]; c[i * 4 + 2] = c[n * 4 + 2]; this.a0[i] = this.a0[n]; L[i] = L[n]; this.ml[i] = this.ml[n]; this.size[i] = this.size[n]; this.grow[i] = this.grow[n]; this.grav[i] = this.grav[n]; this.drag[i] = this.drag[n];
        continue;
      }
      const dr = Math.max(0, 1 - this.drag[i] * dt);
      v[i * 3] *= dr; v[i * 3 + 2] *= dr; v[i * 3 + 1] = v[i * 3 + 1] * dr - this.grav[i] * dt;
      p[i * 3] += v[i * 3] * dt; p[i * 3 + 1] += v[i * 3 + 1] * dt; p[i * 3 + 2] += v[i * 3 + 2] * dt;
      this.size[i] += this.grow[i] * dt;
      const f = L[i] / this.ml[i]; c[i * 4 + 3] = this.a0[i] * Math.min(1, f * 1.8) * Math.min(1, (1 - f) * 10 + .15);
      i++;
    }
    this.n = n; this.g.setDrawRange(0, n);
    this.g.attributes.position.needsUpdate = this.g.attributes.color.needsUpdate = this.g.attributes.size.needsUpdate = true;
  }
}
let pn, pa, scene, tr, trN = 0, trLife, deb, debN = 0, debD, lights, rain, projM, gasT = 0;
const TRMAX = 256, DEBMAX = 140, DM = new THREE.Matrix4(), DE = new THREE.Euler(), DQ = new THREE.Quaternion(), DV = new THREE.Vector3(), DS = new THREE.Vector3();
export function init(sc) {
  scene = sc; const q = G.q.part;
  pn = new PS(Math.round(5200 * q), false); pa = new PS(700, true); scene.add(pn.pts, pa.pts);
  const tg = new THREE.BufferGeometry(); tg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(TRMAX * 6), 3).setUsage(THREE.DynamicDrawUsage));
  tr = new THREE.LineSegments(tg, new THREE.LineBasicMaterial({ color: 0xffd9a0, transparent: true, opacity: .32, blending: THREE.AdditiveBlending, depthWrite: false })); tr.frustumCulled = false; trLife = new Float32Array(TRMAX); trN = 0; scene.add(tr);
  deb = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ roughness: .9 }), DEBMAX); deb.frustumCulled = false; deb.castShadow = true; deb.count = 0; debN = 0;
  debD = []; for (let i = 0; i < DEBMAX; i++) { debD.push({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, r: 0, rv: 0, life: 0, s: .2 }); deb.setColorAt(i, new THREE.Color(.3, .25, .2)); } scene.add(deb);
  lights = []; for (let i = 0; i < 3; i++) { const l = new THREE.PointLight(0xffb060, 0, 60, 1.6); l.userData.t = 0; scene.add(l); lights.push(l); }
  const RN = 1400, base = new Float32Array(RN * 6), end = new Float32Array(RN * 2);
  for (let i = 0; i < RN; i++) { const x = Math.random() * 40, y = Math.random() * 30, z = Math.random() * 40; base.set([x, y, z, x, y, z], i * 6); end[i * 2 + 1] = 1; }
  const rg = new THREE.BufferGeometry(); rg.setAttribute('position', new THREE.BufferAttribute(base, 3)); rg.setAttribute('end', new THREE.BufferAttribute(end, 1));
  rain = new THREE.LineSegments(rg, new THREE.ShaderMaterial({
    uniforms: { time: { value: 0 } }, transparent: true, depthWrite: false,
    vertexShader: 'uniform float time; attribute float end; void main(){ vec3 p=position; p.y-=time*24.; p.x+=time*2.5; p=mod(p-cameraPosition,vec3(40.,30.,40.))-vec3(20.,15.,20.)+cameraPosition; p.y+=end*.85; p.x-=end*.09; gl_Position=projectionMatrix*viewMatrix*vec4(p,1.); }',
    fragmentShader: 'void main(){ gl_FragColor=vec4(.72,.76,.8,.22); }'
  })); rain.frustumCulled = false; rain.visible = G.q.rain; scene.add(rain);
  projM = []; const pg = new THREE.CylinderGeometry(.05, .05, .32, 6), pm = new THREE.MeshStandardMaterial({ color: 0x25231f, roughness: .6, metalness: .5 });
  for (let i = 0; i < 14; i++) { const m = new THREE.Mesh(pg, pm); m.visible = false; scene.add(m); projM.push(m); }
}
export function setView(scale) {
  const f = scene.fog; for (const p of [pn, pa]) { p.mat.uniforms.scale.value = scale; p.mat.uniforms.fogColor.value.copy(f.color); p.mat.uniforms.fogDensity.value = f.density; }
}
export const smoke = (x, y, z, size, life, shade, vx = 0, vy = 1, vz = 0, a = .5) => pn.put(x, y, z, vx + rnd(-.3, .3), vy, vz + rnd(-.3, .3), life * rnd(.7, 1.2), size, size * .45, -.05, shade, shade * .97, shade * .93, a, .5);
export const flame = (x, y, z, size) => pa.put(x, y, z, rnd(-.5, .5), rnd(1, 2.5), rnd(-.5, .5), rnd(.25, .5), size, -size, 0, 1, rnd(.35, .55), .08, .8);
export const flash = (x, y, z, size, life = .07) => pa.put(x, y, z, 0, 0, 0, life, size, size * 3, 0, 1, .78, .42, .7);
export function dirt(x, y, z, n, pw) { for (let i = 0; i < n; i++) { const a = Math.random() * 6.28, s = rnd(.2, 1) * pw; pn.put(x, y + .1, z, Math.cos(a) * s * .6, rnd(.5, 1.3) * pw, Math.sin(a) * s * .6, rnd(.5, 1.4), rnd(.08, .2), 0, 13, .2, .15, .1, 1); } pn.put(x, y + .2, z, 0, .6, 0, rnd(.6, 1.2), .35, .9, 0, .36, .31, .25, .35, 1); }
export function spark(x, y, z, n) { for (let i = 0; i < n; i++) pa.put(x, y, z, rnd(-5, 5), rnd(0, 6), rnd(-5, 5), rnd(.12, .3), .07, 0, 12, 1, .8, .4, 1); }
export function blood(x, y, z, dx, dy, dz, n) {
  for (let i = 0; i < n; i++) pn.put(x, y, z, dx * rnd(.5, 3) + rnd(-1.2, 1.2), dy + rnd(0, 2.5), dz * rnd(.5, 3) + rnd(-1.2, 1.2), rnd(.3, .8), rnd(.04, .1), 0, 11, .3, .015, .015, .95);
  pn.put(x, y, z, dx, .3, dz, .45, .22, .8, 0, .32, .03, .03, .4, 2);
}
export function debris(x, y, z, n, pw, r, g, b) {
  const c = new THREE.Color(r, g, b);
  for (let i = 0; i < n; i++) { const k = debN++ % DEBMAX, d = debD[k], a = Math.random() * 6.28, s = rnd(.3, 1) * pw; Object.assign(d, { x: x + rnd(-.5, .5), y: y + rnd(0, .6), z: z + rnd(-.5, .5), vx: Math.cos(a) * s, vy: rnd(.5, 1.3) * pw, vz: Math.sin(a) * s, r: Math.random() * 6, rv: rnd(-9, 9), life: rnd(5, 9), s: rnd(.12, .4) }); deb.setColorAt(k, c); }
  deb.count = Math.min(DEBMAX, debN); deb.instanceColor.needsUpdate = true;
}
export function tracer(a, b) {
  let i = trN; if (i >= TRMAX) i = Math.random() * TRMAX | 0; else trN++;
  const p = tr.geometry.attributes.position.array; p[i * 6] = a[0]; p[i * 6 + 1] = a[1]; p[i * 6 + 2] = a[2]; p[i * 6 + 3] = b[0]; p[i * 6 + 4] = b[1]; p[i * 6 + 5] = b[2]; trLife[i] = .06;
}
export function light(x, y, z, int, dur) { let b = lights[0]; for (const l of lights) if (l.userData.t < b.userData.t) b = l; b.position.set(x, y, z); b.intensity = int; b.userData.t = dur; b.userData.d = dur; b.userData.i = int; }
export function shake(x, y, z, amt) { for (const P of G.locals) { const c = P.cam.position, d2 = (c.x - x) ** 2 + (c.y - y) ** 2 + (c.z - z) ** 2; P.shake = Math.min(1.6, P.shake + amt / (1 + d2 / 260)); } }
export function explosion(x, y, z, pw, k) {
  const q = G.q.part;
  flash(x, y + .6, z, pw * .9, .09); light(x, y + 2, z, pw * 70, .2); shake(x, y, z, pw * .55);
  for (let i = 0; i < 4 * q; i++) pa.put(x + rnd(-1, 1) * pw * .15, y + .5, z + rnd(-1, 1) * pw * .15, rnd(-2, 2), rnd(2, 7), rnd(-2, 2), rnd(.22, .42), pw * .55, pw, 0, 1, rnd(.4, .6), .1, .8);
  for (let i = 0; i < (9 + pw * 2) * q; i++) { const s = rnd(.1, .2); pn.put(x + rnd(-1, 1) * pw * .3, y + rnd(.2, 1.5), z + rnd(-1, 1) * pw * .3, rnd(-2.5, 2.5), rnd(2, 4 + pw * .9), rnd(-2.5, 2.5), rnd(3, 7), pw * rnd(.3, .6), pw * .28, -.08, s, s * .95, s * .9, .62, .8); }
  for (let i = 0; i < (14 + pw * 5) * q; i++) { const a = Math.random() * 6.28, s = rnd(1, 6) + pw * .4; pn.put(x, y + .2, z, Math.cos(a) * s, rnd(5, 9 + pw * 1.6), Math.sin(a) * s, rnd(1, 2.4), rnd(.12, .36), 0, 14, .19, .14, .09, 1); }
  for (let i = 0; i < 9 * q; i++) { const a = Math.random() * 6.28, s = rnd(5, 9); pn.put(x, y + .4, z, Math.cos(a) * s, rnd(.2, 1.2), Math.sin(a) * s, rnd(2.5, 4.5), pw * .35, pw * .32, 0, .4, .35, .28, .3, 2.2); }
  debris(x, y + .3, z, Math.round(2 + pw * .7 * q), 5 + pw * .8, .17, .13, .09);
  if (k === 4) for (let i = 0; i < 10; i++) flame(x + rnd(-2, 2), y + rnd(0, 2), z + rnd(-2, 2), rnd(1, 2.4));
}
export function update(dt, t) {
  pn.update(dt); pa.update(dt);
  const p = tr.geometry.attributes.position.array; let n = trN;
  for (let i = 0; i < n;) { trLife[i] -= dt; if (trLife[i] <= 0) { n--; for (let j = 0; j < 6; j++) p[i * 6 + j] = p[n * 6 + j]; trLife[i] = trLife[n]; } else i++; }
  trN = n; tr.geometry.setDrawRange(0, n * 2); tr.geometry.attributes.position.needsUpdate = true;
  const dn = deb.count;
  for (let i = 0; i < dn; i++) {
    const d = debD[i]; if (d.life <= 0) continue; d.life -= dt;
    if (d.vy !== 0 || d.y > H(d.x, d.z) + .1) { d.vy -= 13 * dt; d.x += d.vx * dt; d.y += d.vy * dt; d.z += d.vz * dt; d.r += d.rv * dt; const g = H(d.x, d.z) + d.s * .3; if (d.y < g) { d.y = g; if (Math.abs(d.vy) < 2) { d.vy = 0; d.vx = d.vz = 0; d.rv = 0; } else { d.vy = -d.vy * .3; d.vx *= .5; d.vz *= .5; } } }
    const s = d.life > 1 ? d.s : d.s * Math.max(0, d.life);
    deb.setMatrixAt(i, DM.compose(DV.set(d.x, d.y, d.z), DQ.setFromEuler(DE.set(d.r, d.r * .7, 0)), DS.set(s, s * .6, s * 1.3)));
  }
  deb.instanceMatrix.needsUpdate = true;
  for (const l of lights) { if (l.userData.t > 0) { l.userData.t -= dt; l.intensity = l.userData.i * Math.max(0, l.userData.t / l.userData.d); } else l.intensity = 0; }
  rain.material.uniforms.time.value = t;
  projM.forEach((m, i) => { const pr = S.proj[i]; m.visible = !!pr; if (pr) { m.position.set(pr.x, pr.y, pr.z); m.rotation.set(t * 9 + i, 0, t * 7); m.scale.setScalar(pr.k === 1 ? 1 : 2.6); } });
  gasT -= dt;
  if (gasT <= 0) { gasT = .09; for (const c of S.gas) for (let k = 0; k < 2; k++) { const a = Math.random() * 6.28, r = Math.sqrt(Math.random()) * c.r, x = c.x + Math.cos(a) * r, z = c.z + Math.sin(a) * r; pn.put(x, H(x, z) + rnd(.2, 3.2), z, c.vx, rnd(-.05, .15), c.vz, rnd(3.5, 6), c.r * rnd(.45, .8), .3, 0, .56, .6, .2, .17 * Math.min(1, c.life / 6), .1); } }
}
// Visual side of simulation events.
export function present(e) {
  switch (e.e) {
    case 's': {
      const sh = S.soldiers[e.i], o = e.o, h = e.h, dx = h[0] - o[0], dy = h[1] - o[1], dz = h[2] - o[2], l = Math.hypot(dx, dy, dz) || 1;
      if (!(sh && sh.fp && G.locals.length === 1 && e.w < 2)) { flash(o[0], o[1], o[2], e.w >= 2 ? .5 : .38, .05); if (Math.random() < .5) smoke(o[0] + dx / l * .5, o[1], o[2] + dz / l * .5, .25, .7, .75, dx / l, .4, dz / l, .25); }
      if (e.w >= 2 || Math.random() < .25) tracer(o, h);
      if (e.k === 1) dirt(h[0], h[1], h[2], 3, 3); else if (e.k === 2) { dirt(h[0], h[1], h[2], 2, 2); } else if (e.k === 3) { blood(h[0], h[1], h[2], dx / l, .2, dz / l, 6); } else if (e.k >= 4) spark(h[0], h[1], h[2], 5);
      break;
    }
    case 'x': explosion(e.p[0], e.p[1], e.p[2], e.pw, e.k); break;
    case 'cn': { const p = e.p, d = e.d; flash(p[0], p[1], p[2], 1.6, .09); light(p[0], p[1], p[2], 160, .15); for (let i = 0; i < 6; i++) smoke(p[0] + d[0] * i * .4, p[1], p[2] + d[2] * i * .4, .8, 1.6, .6, d[0] * 3, .5, d[2] * 3, .4); shake(p[0], p[1], p[2], 1.2); break; }
    case 'd': { const s = S.soldiers[e.id]; if (s && e.c !== 'gas') { blood(s.x, s.y + 1.1, s.z, e.imp[0] * .3, 1, e.imp[2] * .3, e.c === 'x' ? 16 : 9); stain(s.x, s.z); } break; }
    case 'sd': { const c = [[.5, .44, .33], [.33, .25, .16], [.45, .45, .43], [.42, .24, .2], [.15, .14, .13]][e.k]; debris(e.p[0], e.p[1], e.p[2], e.k === 4 ? 2 : 5, 4, c[0], c[1], c[2]); smoke(e.p[0], e.p[1], e.p[2], 1, 1.6, .5, 0, .8, 0, .35); break; }
    case 'vd': if (e.p) { debris(e.p[0], e.p[1], e.p[2], 12, 9, .3, .25, .18); } break;
    case 'm': if (e.hit) blood(e.p[0], e.p[1], e.p[2], 0, .5, 0, 7); break;
  }
}
