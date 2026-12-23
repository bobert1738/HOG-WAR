// Boot, menus, match lifecycle, render loop (single view, split-screen, online host/client).
import * as THREE from 'three';
import { G, S } from './g.js';
import { W, build as buildWorld, updateMeshes, applyLog, killStruct, march } from './world.js';
import * as SOL from './soldiers.js';
import * as V from './vehicles.js';
import * as SIM from './sim.js';
import * as FX from './fx.js';
import * as A from './audio.js';
import { Player, KBM, Pad, Touch } from './player.js';
import { HostNet, ClientNet, makeCode } from './net.js';
import { r2 } from './util.js';

const $ = id => document.getElementById(id), qs = new URLSearchParams(location.search);
const isTouch = 'ontouchstart' in window && navigator.maxTouchPoints > 0 && Math.min(screen.width, screen.height) < 900;
try { Object.assign(G.set, JSON.parse(localStorage.getItem('hogwar') || '{}')); } catch (e) { }
if (!localStorage.getItem('hogwar') && isTouch) G.set.quality = 'low';
if (qs.get('q')) G.set.quality = qs.get('q');
const save = () => { try { localStorage.setItem('hogwar', JSON.stringify(G.set)); } catch (e) { } };
function applyQuality() {
  const q = G.set.quality, dpr = window.devicePixelRatio || 1;
  Object.assign(G.q, q === 'low' ? { part: .4, shadows: false, shadowSize: 512, px: Math.max(.7, Math.min(dpr, 2) * .5), rain: true, far: 300, fog: .0085, tStep: 2 }
    : q === 'med' ? { part: .7, shadows: true, shadowSize: 1024, px: Math.min(dpr, 1.25) * .85, rain: true, far: 420, fog: .0062, tStep: 1 }
      : { part: 1, shadows: true, shadowSize: 2048, px: Math.min(dpr, 1.5), rain: true, far: 560, fog: .005, tStep: 1 });
  if (G.renderer) { G.renderer.setPixelRatio(G.q.px); G.renderer.shadowMap.enabled = G.q.shadows; }
}
const canvas = $('c');
const renderer = G.renderer = new THREE.WebGLRenderer({ canvas, antialias: G.set.quality !== 'low', powerPreference: 'high-performance' });
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
applyQuality(); renderer.setSize(innerWidth, innerHeight, false);
addEventListener('resize', () => renderer.setSize(innerWidth, innerHeight, false));

let scene, sun, net = null, cfg = null, last = 0, tallyT = 0;
function buildScene() {
  scene = G.scene = new THREE.Scene();
  const fogC = new THREE.Color(0x767a78); scene.fog = new THREE.FogExp2(fogC, G.q.fog); scene.background = fogC;
  const sky = new THREE.Mesh(new THREE.SphereGeometry(900, 24, 12), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false, uniforms: { h: { value: fogC }, z: { value: new THREE.Color(0x3d4347) } },
    vertexShader: 'varying vec3 p; void main(){ p=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
    fragmentShader: 'uniform vec3 h; uniform vec3 z; varying vec3 p; float n(vec2 v){return fract(sin(dot(v,vec2(12.9898,78.233)))*43758.5453);} float sn(vec2 v){vec2 i=floor(v),f=fract(v);f=f*f*(3.-2.*f);return mix(mix(n(i),n(i+vec2(1,0)),f.x),mix(n(i+vec2(0,1)),n(i+vec2(1,1)),f.x),f.y);} void main(){ vec3 d=normalize(p); float t=smoothstep(0.,.55,d.y); vec2 uv=d.xz/(d.y+.25)*1.6; float c=sn(uv)*.6+sn(uv*2.3)*.3+sn(uv*5.)*.1; vec3 col=mix(h,z*(.7+c*.75),t); gl_FragColor=vec4(col,1.);\n#include <colorspace_fragment>\n}'
  })); sky.renderOrder = -1; sky.frustumCulled = false; scene.add(sky); G.sky = sky;
  scene.add(new THREE.HemisphereLight(0xb9c1c9, 0x6e6252, 1.75));
  sun = new THREE.DirectionalLight(0xfff0dc, 1.35); sun.castShadow = G.q.shadows; sun.shadow.mapSize.set(G.q.shadowSize, G.q.shadowSize);
  const sc = sun.shadow.camera; sc.left = sc.bottom = -48; sc.right = sc.top = 48; sc.near = 1; sc.far = 260; sun.shadow.bias = -.0006; sun.shadow.normalBias = .05;
  scene.add(sun, sun.target);
  buildWorld(scene); SOL.initRender(scene); V.initRender(scene); FX.init(scene);
}
function teardown() {
  for (const P of G.locals) P.dispose(); G.locals = [];
  if (scene) { scene.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) { for (const m of [].concat(o.material)) { if (m.map) m.map.dispose(); m.dispose(); } } if (o.isInstancedMesh) o.dispose(); }); renderer.renderLists.dispose(); }
  scene = G.scene = null; G.ev.length = 0; G.running = false;
}
const mkDev = d => d === 'touch' ? new Touch() : d === 'kbm' ? new KBM() : new Pad(+d.slice(3));

// cfg: { mode:'single'|'split'|'host'|'client', seed, locals:[{team,dev}], sid, sync }
function startMatch(c) {
  cfg = c; teardown(); applyQuality(); show('load');
  G.mode = c.mode; G.isClient = c.mode === 'client'; G.paused = false;
  SIM.newMatch(c.seed);
  if (c.sync) { applyLog(c.sync.craters); for (const id of c.sync.dead) killStruct(W.structs[id]); S.time = c.sync.time; }
  buildScene();
  c.locals.forEach((l, i) => {
    const P = new Player(i, l.team, mkDev(l.dev));
    P.bind(G.isClient ? S.soldiers[c.sid] : SIM.claimHuman(l.team, 1, i)); if (P.s) { P.s.ctrl = 1; P.s.pidx = i; P.s.name = G.set.name; }
    G.locals.push(P);
  });
  layout();
  if (G.isClient) {
    G.act = {
      fire(s, w, ox, oy, oz, dx, dy, dz) { net.send({ t: 'fire', w, o: [r2(ox), r2(oy), r2(oz)], d: [dx, dy, dz], rt: net.rt }); const h = march(ox, oy, oz, dx, dy, dz, w ? 90 : 420); const e = { e: 's', w, i: s.id, o: [ox, oy, oz], h: [ox + dx * h.t, oy + dy * h.t, oz + dz * h.t], k: h.kind }; s.aimT = 1.5; FX.present(e); A.present(e); },
      grenade(s, ox, oy, oz, vx, vy, vz) { if (s.gren > 0) { s.gren--; net.send({ t: 'gren', v: [r2(vx), r2(vy), r2(vz)] }); } },
      melee(s) { s.swT = .45; net.send({ t: 'melee' }); }, interact() { net.send({ t: 'int' }); }, mask(s, on) { s.mask = on; }
    };
  } else G.act = { fire: SIM.fireShot, grenade: SIM.throwGrenade, melee: SIM.melee, interact: V.interact, mask(s, on) { s.mask = on; } };
  $('menu').style.display = 'none'; $('hud').style.display = 'block'; $('touch') && ($('touch').style.display = 'block');
  G.running = true; last = performance.now(); A.init();
  if (c.locals.some(l => l.dev === 'kbm') && canvas.requestPointerLock) try { const p = canvas.requestPointerLock(); if (p && p.catch) p.catch(() => { }); } catch (e) { }
}
function layout() {
  const n = G.locals.length;
  G.locals.forEach((P, i) => n === 1 ? P.setRect(0, 0, 1, 1) : G.set.split === 'v' ? P.setRect(i * .5, 0, .5, 1) : P.setRect(0, i * .5, 1, .5));
}
function handle(e, fromNet) {
  if (fromNet) net.apply(e);
  if (e.e === 'r' || e.e === 'el') { const s = S.soldiers[e.id]; if (e.c) SOL.addCorpse(s.team, e.c[0], e.c[1], e.c[2]); if (e.e === 'r') for (const P of G.locals) if (P.s === s) P.onRespawn(); }
  else if (e.e === 's') { const sh = S.soldiers[e.i]; if (sh) sh.aimT = 1.5; if (fromNet && e.i === net.sid && e.w < 2) return; }
  else if (e.e === 'end') showEnd(e.w);
  FX.present(e); A.present(e);
}
const STEP = 1 / 60;
function frame(now, forcedDt) {
  if (!forcedDt) requestAnimationFrame(frame);
  if (!G.running || !scene) return;
  const dt = forcedDt || Math.min(.05, (now - last) / 1000); last = now; G.frame++;
  const frozen = G.paused && (G.mode === 'single' || G.mode === 'split');
  if (!frozen) {
    for (const P of G.locals) P.update(dt);
    if (G.isClient) { net.step(dt); if ((tallyT -= dt) <= 0) { tallyT = .5; SIM.tally(false); } }
    else {
      SIM.step(dt);
      for (let i = 0; i < G.ev.length; i++) { const e = G.ev[i]; handle(e, false); if (net) net.queue(e); }
      G.ev.length = 0; if (net) net.tick(dt);
    }
    A.flushCalls();
    const t = now / 1000;
    SOL.render(dt); V.render(dt); FX.update(dt, t); updateMeshes();
    for (const P of G.locals) P.post(dt, t);
    A.frame(dt, t);
  }
  draw();
}
function draw() {
  const w = canvas.width, h = canvas.height, split = G.locals.length > 1;
  renderer.setScissorTest(split);
  for (const P of G.locals) {
    const [rx, ry, rw, rh] = P.rect, vw = Math.round(rw * w), vh = Math.round(rh * h);
    renderer.setViewport(rx * w / G.q.px, (1 - ry - rh) * h / G.q.px, vw / G.q.px, vh / G.q.px); renderer.setScissor(rx * w / G.q.px, (1 - ry - rh) * h / G.q.px, vw / G.q.px, vh / G.q.px);
    const a = vw / vh; if (Math.abs(P.cam.aspect - a) > .001) { P.cam.aspect = a; P.cam.updateProjectionMatrix(); }
    const c = P.cam.position; sun.position.set(c.x + 70, c.y + 90, c.z + 12); sun.target.position.copy(c); sun.target.updateMatrixWorld();
    G.sky.position.copy(c);
    FX.setView(vh / (2 * Math.tan(P.cam.fov * Math.PI / 360)));
    if (split) SOL.hideOwn(P.s, true);
    renderer.render(scene, P.cam);
    if (split) SOL.hideOwn(P.s, false);
  }
}

// ---------------- menus ----------------
function show(id) { $('menu').style.display = 'flex'; for (const s of document.querySelectorAll('.screen')) s.classList.toggle('on', s.id === 'm-' + id); }
function toMenu() { if (net) { net.close(); net = null; } teardown(); $('hud').style.display = 'none'; $('status').textContent = ''; if (document.exitPointerLock) document.exitPointerLock(); show('main'); }
G.pause = () => { if (!G.running || S.over) return; G.paused = !G.paused; if (G.paused) { if (document.exitPointerLock) document.exitPointerLock(); show('pause'); } else resume(); };
function resume() { G.paused = false; $('menu').style.display = 'none'; last = performance.now(); if (cfg.locals.some(l => l.dev === 'kbm')) try { const p = canvas.requestPointerLock(); if (p && p.catch) p.catch(() => { }); } catch (e) { } }
function showEnd(w) {
  if (document.exitPointerLock) document.exitPointerLock();
  const mine = G.locals.some(P => P.team === w), all = G.locals.every(P => P.team === w);
  $('etitle').textContent = (w ? 'BLUE' : 'RED') + ' TEAM WINS' + (G.locals.length === 1 ? (mine ? ' — VICTORY' : ' — DEFEAT') : all ? '' : '');
  $('estats').textContent = `Battle lasted ${Math.floor(S.time / 60)} min ${Math.floor(S.time % 60)} s. ` + G.locals.map((P, i) => P.s ? `Player ${i + 1}: ${P.s.kills} kills` : '').join(' · ');
  $('erestart').disabled = G.isClient; setTimeout(() => show('end'), 2500);
}
function restart() { const seed = Math.random() * 1e9 | 0; if (G.isClient) return; startMatch({ ...cfg, seed, sync: null }); if (net) net.begin(seed); }
canvas.addEventListener('click', () => { A.init(); if (G.running && !G.paused && cfg && cfg.locals.some(l => l.dev === 'kbm') && !document.pointerLockElement) try { const p = canvas.requestPointerLock(); if (p && p.catch) p.catch(() => { }); } catch (e) { } });
document.addEventListener('pointerlockchange', () => { if (!document.pointerLockElement && G.running && !G.paused && !S.over && cfg && cfg.locals.length === 1 && cfg.locals[0].dev === 'kbm' && !qs.has('auto')) G.pause(); });
document.addEventListener('visibilitychange', () => { last = performance.now(); });
const defDev = () => isTouch ? 'touch' : 'kbm';
for (const b of document.querySelectorAll('[data-go]')) b.onclick = () => { A.init(); const g = b.dataset.go; if (g === 'host') hostFlow(); else if (g === 'settings') { settingsBack = 'main'; show('settings'); } else show(g); if (g === 'split') padNote(); };
for (const b of document.querySelectorAll('[data-team]')) b.onclick = () => startMatch({ mode: 'single', seed: Math.random() * 1e9 | 0, locals: [{ team: +b.dataset.team, dev: defDev() }] });
const pick = (a, b, fn) => { $(a).onclick = () => { $(a).classList.add('sel'); $(b).classList.remove('sel'); fn(0); }; $(b).onclick = () => { $(b).classList.add('sel'); $(a).classList.remove('sel'); fn(1); }; };
pick('scope0', 'scope1', v => { G.set.scope = !!v; save(); }); if (G.set.scope) $('scope1').click();
pick('splith', 'splitv', v => { G.set.split = v ? 'v' : 'h'; save(); }); if (G.set.split === 'v') $('splitv').click();
function padNote() { const n = (navigator.getGamepads ? [...navigator.getGamepads()] : []).filter(Boolean).length; $('padnote').textContent = n ? `${n} gamepad${n > 1 ? 's' : ''} detected.` : 'No gamepad detected yet — connect one and press any button on it.'; }
addEventListener('gamepadconnected', padNote);
$('splitgo').onclick = () => { const d1 = $('sp1d').value, d2 = $('sp2d').value; if (d1 === d2) { $('padnote').textContent = 'Each player needs a different input device.'; return; } startMatch({ mode: 'split', seed: Math.random() * 1e9 | 0, locals: [{ team: +$('sp1t').value, dev: d1 }, { team: +$('sp2t').value, dev: d2 }] }); };
// settings
let settingsBack = 'main';
function syncSettings() { $('sname').value = G.set.name; $('ssens').value = G.set.sens; $('svol').value = G.set.vol; $('srelay').value = G.set.relay; $('sinv').textContent = 'Invert flight Y: ' + (G.set.invertFly ? 'on' : 'off'); $('ssub').textContent = 'Subtitles: ' + (G.set.subs ? 'on' : 'off'); for (const b of document.querySelectorAll('[data-q]')) b.classList.toggle('sel', b.dataset.q === G.set.quality); }
for (const b of document.querySelectorAll('[data-q]')) b.onclick = () => { G.set.quality = b.dataset.q; applyQuality(); if (scene) { scene.fog.density = G.q.fog; sun.castShadow = G.q.shadows; } syncSettings(); save(); };
$('sname').oninput = e => { G.set.name = e.target.value || 'Pig'; save(); }; $('ssens').oninput = e => { G.set.sens = +e.target.value; save(); }; $('svol').oninput = e => { G.set.vol = +e.target.value; A.setVolume(G.set.vol); save(); }; $('srelay').oninput = e => { G.set.relay = e.target.value.trim(); save(); };
$('sinv').onclick = () => { G.set.invertFly = !G.set.invertFly; syncSettings(); save(); }; $('ssub').onclick = () => { G.set.subs = !G.set.subs; syncSettings(); save(); };
$('sback').onclick = () => show(settingsBack); syncSettings();
for (const b of document.querySelectorAll('[data-go2]')) b.onclick = () => { settingsBack = 'pause'; show('settings'); };
$('presume').onclick = resume; $('prestart').onclick = restart; $('pquit').onclick = toMenu; $('erestart').onclick = restart; $('equit').onclick = toMenu;
// online
const plist = (el, l) => { $(el).innerHTML = l.map(p => `<div><span>${String(p.name).replace(/[<>&]/g, '')}</span><span>${p.team ? 'BLUE' : 'RED'} · ${p.ready ? 'READY' : 'not ready'}</span></div>`).join(''); };
async function hostFlow() {
  show('host'); $('herr').textContent = ''; $('hstart').disabled = true; $('hcode').textContent = '······'; $('hvia').textContent = 'Opening room…';
  const code = makeCode();
  net = new HostNet(code, {
    ready: () => { $('hcode').textContent = code; $('hvia').textContent = net.via === 'relay' ? 'via relay server' : 'peer-to-peer (WebRTC)'; net.hostReady = true; net.ui.lobby(net.lobby()); },
    error: m => { $('herr').textContent = m; if (G.running && G.mode === 'host') $('status').textContent = m; },
    lobby: l => { plist('hplayers', l); $('hstart').disabled = !net.hostReady || !net.allReady(); }
  });
  try { await net.open(); } catch (e) { $('herr').textContent = e.message; }
}
pick('hteam0', 'hteam1', v => { if (net) { net.hostTeam = v; net.pushLobby(); } });
$('hstart').onclick = () => { const seed = Math.random() * 1e9 | 0; startMatch({ mode: 'host', seed, locals: [{ team: net.hostTeam, dev: defDev() }] }); net.begin(seed); };
$('hback').onclick = toMenu; $('jback').onclick = toMenu;
let jteam = 0, jready = false;
$('jgo').onclick = async () => {
  const code = $('jcode').value.trim().toUpperCase(); if (code.length !== 6) { $('jerr').textContent = 'Enter the six-character room code'; return; }
  $('jerr').textContent = 'Connecting…'; if (net) net.close();
  net = new ClientNet(code, jteam, {
    status: m => { $('status').textContent = m; if (!G.running) $('jerr').textContent = m === 'Connected' ? '' : m; },
    error: m => { $('jerr').textContent = m; $('status').textContent = m; if (G.running) setTimeout(toMenu, 2500); },
    lobby: l => { $('jlobby').style.display = 'block'; $('jgo').style.display = 'none'; plist('jplayers', l); },
    start: m => startMatch({ mode: 'client', seed: m.seed, sid: m.sid, sync: m.sync, locals: [{ team: m.team, dev: defDev() }] }),
    event: e => { if (G.running && scene) handle(e, true); }
  });
  G.net = net; try { await net.open(); } catch (e) { $('jerr').textContent = e.message; }
};
pick('jteam0', 'jteam1', v => { jteam = v; if (net && net.setLobby) net.setLobby(jteam, jready); });
$('jready').onclick = () => { jready = !jready; $('jready').classList.toggle('sel', jready); $('jready').textContent = jready ? 'Ready ✓' : 'Ready up'; if (net && net.setLobby) net.setLobby(jteam, jready); };

// test / automation hooks
window.HOG = { G, S, SIM, W, V, startMatch, frame: dt => frame(performance.now(), dt), get net() { return net; } };
if (qs.has('auto')) startMatch({ mode: qs.get('auto'), seed: +(qs.get('seed') || 12345), locals: qs.get('auto') === 'split' ? [{ team: 0, dev: 'kbm' }, { team: 1, dev: 'pad0' }] : [{ team: +(qs.get('team') || 0), dev: 'kbm' }] });
if (!qs.has('noloop')) requestAnimationFrame(frame);
