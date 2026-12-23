// Procedural battlefield audio (no sample files): spatialised one-shots, engine/rain/mask loops, shouted callouts.
import { G, S } from './g.js';
import { clamp } from './util.js';
import { CALLS } from './sim.js';

let ctx = null, master, muff, nbuf, voices = 0, loops = null, muffled = false;
export function init() {
  if (ctx) { if (ctx.state !== 'running') ctx.resume(); return; }
  const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
  ctx = new AC(); master = ctx.createGain(); master.gain.value = G.set.vol;
  muff = ctx.createBiquadFilter(); muff.type = 'lowpass'; muff.frequency.value = 20000;
  const comp = ctx.createDynamicsCompressor(); master.connect(muff); muff.connect(comp); comp.connect(ctx.destination);
  nbuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate); const d = nbuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
}
export const setVolume = v => { if (master) master.gain.value = v; };
function hear(x, y, z) {
  let bd = 1e9, pan = 0;
  for (const P of G.locals) { const c = P.cam.position, dx = x - c.x, dy = y - c.y, dz = z - c.z, d = Math.hypot(dx, dy, dz); if (d < bd) { bd = d; const yw = P.viewYaw || 0; pan = d < .5 ? 0 : clamp(-(dx * Math.cos(yw) - dz * Math.sin(yw)) / d, -1, 1); } }
  return [bd, G.locals.length > 1 ? pan * .3 : pan];
}
function noise(t, dur, f, q, type, gain, out, f2) {
  const s = ctx.createBufferSource(); s.buffer = nbuf; s.loop = true; const fl = ctx.createBiquadFilter(); fl.type = type; fl.frequency.setValueAtTime(f, t); fl.Q.value = q; if (f2) fl.frequency.exponentialRampToValueAtTime(f2, t + dur);
  const g = ctx.createGain(); g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(.0008, t + dur); s.connect(fl); fl.connect(g); g.connect(out); s.start(t, Math.random()); s.stop(t + dur + .05);
}
function tone(t, dur, f0, f1, type, gain, out, vib) {
  const o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
  const g = ctx.createGain(); g.gain.setValueAtTime(.0008, t); g.gain.exponentialRampToValueAtTime(gain, t + Math.min(.03, dur * .2)); g.gain.exponentialRampToValueAtTime(.0008, t + dur);
  if (vib) { const l = ctx.createOscillator(), lg = ctx.createGain(); l.frequency.value = vib; lg.gain.value = f0 * .04; l.connect(lg); lg.connect(o.frequency); l.start(t); l.stop(t + dur); }
  o.connect(g); g.connect(out); o.start(t); o.stop(t + dur + .05);
}
const REF = { rifle: 22, pistol: 14, mg: 22, cannon: 40, expl: 55, gren: 35, whistle: 30, shell: 30, siren: 90, bolt: 3, reload: 3, hit: 6, stab: 5, ric: 6, hiss: 6, engdie: 30, cough: 4, yell: 14, thud: 5, mgreload: 4, mask: 3 };
export function play(kind, x, y, z, vol = 1, arg = 0) {
  if (!ctx || ctx.state !== 'running') return;
  const [d, pan] = hear(x, y, z), ref = REF[kind] || 10;
  if (d > ref * 28 || (voices > 30 && d > 50) || voices > 44) return;
  const t = ctx.currentTime + Math.min(1.6, d / 340), out = ctx.createGain(); out.gain.value = vol * ref / (ref + d);
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = Math.max(450, 17000 / (1 + d / 45));
  out.connect(lp);
  if (ctx.createStereoPanner) { const pn = ctx.createStereoPanner(); pn.pan.value = pan; lp.connect(pn); pn.connect(master); } else lp.connect(master);
  voices++; let len = .5;
  switch (kind) {
    case 'rifle': noise(t, .24, 1900, .5, 'bandpass', 1.1, out, 350); tone(t, .13, 170, 48, 'sine', 1, out); if (d > 60) noise(t + .12, .7, 500, .4, 'lowpass', .25, out, 120); len = .9; break;
    case 'pistol': noise(t, .13, 2600, .6, 'bandpass', .8, out, 600); tone(t, .08, 230, 80, 'sine', .7, out); break;
    case 'mg': noise(t, .1, 1500, .6, 'bandpass', .85, out, 400); tone(t, .07, 150, 60, 'square', .35, out); len = .2; break;
    case 'cannon': noise(t, .7, 700, .3, 'lowpass', 1.6, out, 70); tone(t, .55, 95, 28, 'sine', 1.4, out); len = 1; break;
    case 'expl': noise(t, 1.7, 950, .3, 'lowpass', 1.7, out, 55); tone(t, 1.1, 72, 22, 'sine', 1.6, out); noise(t, .22, 3200, .5, 'bandpass', .5, out); len = 2; break;
    case 'gren': noise(t, .9, 1300, .3, 'lowpass', 1.3, out, 90); tone(t, .5, 110, 35, 'sine', 1.1, out); len = 1.1; break;
    case 'whistle': tone(t, .85, 2900, 2850, 'sine', .5, out, 28); tone(t + 1, .7, 2950, 2880, 'sine', .5, out, 28); len = 2; break;
    case 'shell': { const o = ctx.createOscillator(), g = ctx.createGain(), du = arg || 1.6; o.type = 'sine'; o.frequency.setValueAtTime(1700, t); o.frequency.exponentialRampToValueAtTime(420, t + du); g.gain.setValueAtTime(.001, t); g.gain.exponentialRampToValueAtTime(.4, t + du); o.connect(g); g.connect(out); o.start(t); o.stop(t + du); noise(t, du, 2500, 2, 'bandpass', .12, out, 900); len = du + .2; break; }
    case 'siren': { const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'sawtooth'; o.frequency.setValueAtTime(260, t); for (let i = 0; i < 3; i++) { o.frequency.linearRampToValueAtTime(820, t + i * 4 + 2); o.frequency.linearRampToValueAtTime(330, t + i * 4 + 4); } g.gain.setValueAtTime(.001, t); g.gain.linearRampToValueAtTime(.5, t + 1.5); g.gain.setValueAtTime(.5, t + 10.5); g.gain.linearRampToValueAtTime(.001, t + 12); const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 1400; o.connect(f); f.connect(g); g.connect(out); o.start(t); o.stop(t + 12.1); len = 12.2; break; }
    case 'bolt': noise(t, .04, 3200, 2, 'bandpass', .5, out); noise(t + .28, .05, 2400, 2, 'bandpass', .5, out); noise(t + .62, .04, 3600, 2, 'bandpass', .45, out); len = .8; break;
    case 'reload': for (let i = 0; i < 4; i++) noise(t + i * .45, .05, 2200 + i * 300, 2, 'bandpass', .45, out); len = 2; break;
    case 'mgreload': for (let i = 0; i < 6; i++) noise(t + i * .7, .07, 1800 + (i % 3) * 500, 2, 'bandpass', .5, out); len = 4.5; break;
    case 'hit': noise(t, .09, 420, .7, 'lowpass', .9, out); break;
    case 'stab': noise(t, .12, 900, 1, 'bandpass', .7, out); noise(t + .05, .1, 350, .7, 'lowpass', .7, out); break;
    case 'ric': tone(t, .18, 3400, 1300, 'sine', .22, out); break;
    case 'hiss': noise(t, 1.4, 5000, .5, 'highpass', .4, out); len = 1.5; break;
    case 'engdie': tone(t, 1.6, 95, 28, 'sawtooth', .6, out, 9); len = 1.7; break;
    case 'cough': noise(t, .13, 750, 1.5, 'bandpass', .7, out); noise(t + .22, .16, 650, 1.5, 'bandpass', .7, out); break;
    case 'yell': tone(t, .45, 190 + Math.random() * 60, 150, 'sawtooth', .5, out, 6); noise(t, .4, 1100, 3, 'bandpass', .35, out); break;
    case 'thud': noise(t, .15, 180, .7, 'lowpass', .8, out); break;
    case 'mask': noise(t, .5, 900, 1, 'bandpass', .3, out, 300); break;
  }
  setTimeout(() => voices--, (len + Math.min(1.6, d / 340)) * 1000 + 100);
}
// Callouts: a spatial shout at each shouter + one intelligible spoken line for the nearest listener on that team.
const pend = new Map(); let lastSay = {};
export function call(k, team, x, y, z) {
  play('yell', x, y, z, 1);
  for (const P of G.locals) { if (P.team !== team) continue; const d = Math.hypot(P.cam.position.x - x, P.cam.position.z - z); if (!pend.has(k) || pend.get(k) > d) pend.set(k, d); }
}
export function flushCalls() {
  for (const [k, d] of pend) {
    const now = performance.now(); if (now - (lastSay[k] || 0) < 3500 || d > 110) continue; lastSay[k] = now;
    for (const P of G.locals) if (P.sub) P.sub(CALLS[k], d);
    const sp = window.speechSynthesis; if (!sp || !ctx) continue;
    try { if (sp.pending) sp.cancel(); const u = new SpeechSynthesisUtterance(CALLS[k].toLowerCase()); u.pitch = .45 + Math.random() * .4; u.rate = 1.3; u.volume = clamp(G.set.vol * 1.3 * 16 / (16 + d), .05, 1) * (muffled ? .55 : 1); sp.speak(u); } catch (e) { }
  }
  pend.clear();
}
function loop(type, f, fl, flf) {
  const g = ctx.createGain(); g.gain.value = 0; let src;
  if (type === 'noise') { src = ctx.createBufferSource(); src.buffer = nbuf; src.loop = true; } else { src = ctx.createOscillator(); src.type = type; src.frequency.value = f; }
  const b = ctx.createBiquadFilter(); b.type = fl; b.frequency.value = flf; src.connect(b); b.connect(g); g.connect(master); src.start();
  return { g, src, b };
}
export function frame(dt, t) {
  if (!ctx || ctx.state !== 'running') return;
  if (!loops) loops = { rain: loop('noise', 0, 'highpass', 2800), wind: loop('noise', 0, 'lowpass', 260), breath: loop('noise', 0, 'bandpass', 620), tanks: [0, 1, 2, 3].map(() => loop('sawtooth', 40, 'lowpass', 260)), planes: [0, 1, 2, 3].map(() => loop('sawtooth', 80, 'lowpass', 1000)) };
  const on = G.running && !G.paused, now = ctx.currentTime, set = (l, v) => l.g.gain.setTargetAtTime(on ? v : 0, now, .08);
  set(loops.rain, G.q.rain ? .035 : 0); set(loops.wind, .07);
  const P0 = G.locals[0], masked = !!(P0 && P0.s && P0.s.mask && P0.s.alive);
  if (masked !== muffled) { muffled = masked; muff.frequency.setTargetAtTime(masked ? 950 : 20000, now, .15); }
  set(loops.breath, masked ? .5 * (.35 + .65 * Math.max(0, Math.sin(t * 2.3))) : 0);
  S.tanks.forEach((k, i) => { const l = loops.tanks[i]; if (!l) return; const [d] = hear(k.x, k.y, k.z); l.src.frequency.setTargetAtTime(34 + Math.abs(k.speed) * 9, now, .1); set(l, k.alive && k.user ? .5 * 25 / (25 + d) : 0); });
  S.planes.forEach((p, i) => { const l = loops.planes[i]; if (!l) return; const [d] = hear(p.x, p.y, p.z); l.src.frequency.setTargetAtTime(p.engDead ? 30 : 62 + p.thr * 55 + p.speed * .6, now, .1); set(l, p.alive && (p.thr > .02 || !p.onG) ? .45 * 45 / (45 + d) : 0); });
}
// Sound side of simulation events.
const GUN = ['rifle', 'pistol', 'mg', 'mg', 'mg'];
export function present(e) {
  switch (e.e) {
    case 's': play(GUN[e.w], e.o[0], e.o[1], e.o[2], 1); if (e.k === 3) play('hit', e.h[0], e.h[1], e.h[2]); else if (e.k >= 4 && Math.random() < .5) play('ric', e.h[0], e.h[1], e.h[2]); break;
    case 'x': play(e.k === 1 ? 'gren' : 'expl', e.p[0], e.p[1], e.p[2], .7 + e.pw * .08); break;
    case 'cn': play('cannon', e.p[0], e.p[1], e.p[2]); break;
    case 'in': play('shell', e.p[0], 30, e.p[1], 1, e.dt); break;
    case 'w': play('whistle', e.p[0], e.p[1], e.p[2]); break;
    case 'si': play('siren', 0, 5, -80, 1); play('siren', 0, 5, 80, 1); break;
    case 'c': call(e.k, e.t, e.p[0], e.p[1], e.p[2]); break;
    case 'm': play('stab', e.p[0], e.p[1], e.p[2]); break;
    case 'd': { const s = S.soldiers[e.id]; if (s) play('thud', s.x, s.y, s.z); break; }
    case 'snd': play(e.k, e.p[0], e.p[1], e.p[2]); break;
  }
}
