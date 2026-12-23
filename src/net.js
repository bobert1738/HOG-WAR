// Online play. The host browser runs the authoritative simulation; clients send inputs, predict their own
// soldier, interpolate everyone else from binary snapshots and replay battle events.
// Transport: WebRTC data channels via PeerJS (zero setup) or the bundled WebSocket relay (server/relay.js).
import { G, S } from './g.js';
import { clamp, angd, r2 } from './util.js';
import { W, killStruct } from './world.js';
import * as SIM from './sim.js';
import * as V from './vehicles.js';

export const makeCode = () => Array.from({ length: 6 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.random() * 32 | 0]).join('');
const token = () => { try { let t = sessionStorage.getItem('hogTok'); if (!t) { t = Math.random().toString(36).slice(2); sessionStorage.setItem('hogTok', t); } return t; } catch (e) { return Math.random().toString(36).slice(2); } };

// ---------- transports ----------
export async function relayUrl() {
  if (G.set.relay) return G.set.relay.replace(/^http/, 'ws').replace(/\/?$/, '').replace(/\/relay$/, '') + '/relay';
  try { const r = await fetch('relay-info', { cache: 'no-store' }); if (r.ok && (await r.json()).hogwar) return (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/relay'; } catch (e) { }
  return null;
}
function loadPeer() { return new Promise((res, rej) => { if (window.Peer) return res(); const s = document.createElement('script'); s.src = 'vendor/peerjs.min.js'; s.onload = res; s.onerror = () => rej(new Error('PeerJS failed to load')); document.head.appendChild(s); }); }
const toAB = d => d instanceof ArrayBuffer ? d : ArrayBuffer.isView(d) ? d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength) : d;
class WSHost {
  constructor(url, code, h) {
    this.h = h; const ws = this.ws = new WebSocket(url); ws.binaryType = 'arraybuffer';
    ws.onopen = () => ws.send(JSON.stringify({ op: 'host', code }));
    ws.onmessage = e => { const m = JSON.parse(e.data); if (m.op === 'ok') h.ready(); else if (m.op === 'err') h.error(m.msg); else if (m.op === 'join') h.join(m.cid); else if (m.op === 'leave') h.leave(m.cid); else if (m.from) h.msg(m.from, m.d); };
    ws.onerror = () => h.error('Relay server unreachable'); ws.onclose = () => h.error('Relay connection closed');
  }
  send(cid, str) { if (this.ws.readyState === 1) this.ws.send(JSON.stringify({ to: cid, d: str })); }
  broadcast(d) { if (this.ws.readyState !== 1) return; typeof d === 'string' ? this.ws.send(JSON.stringify({ to: '*', d })) : this.ws.send(d); }
  close() { this.ws.onclose = null; this.ws.close(); }
}
class WSClient {
  constructor(url, code, h) {
    this.h = h; const ws = this.ws = new WebSocket(url); ws.binaryType = 'arraybuffer';
    ws.onopen = () => ws.send(JSON.stringify({ op: 'join', code }));
    ws.onmessage = e => { if (typeof e.data !== 'string') return h.msg(e.data); if (e.data === '{"op":"ok"}') return h.open(); if (e.data.startsWith('{"op":"err"')) return h.error(JSON.parse(e.data).msg); h.msg(e.data); };
    ws.onclose = () => h.close(); ws.onerror = () => { };
  }
  send(str) { if (this.ws.readyState === 1) this.ws.send(str); }
  close() { this.ws.onclose = null; this.ws.close(); }
}
class PeerHost {
  constructor(code, h) {
    this.conns = new Map(); const p = this.peer = new window.Peer('hogwar-' + code);
    p.on('open', () => h.ready());
    p.on('connection', c => { c.on('open', () => { this.conns.set(c.peer, c); h.join(c.peer); }); c.on('data', d => h.msg(c.peer, d)); c.on('close', () => { this.conns.delete(c.peer); h.leave(c.peer); }); c.on('error', () => { }); });
    p.on('disconnected', () => { try { p.reconnect(); } catch (e) { } });
    p.on('error', e => { if (e.type === 'unavailable-id') h.error('Room code already in use'); else if (!this.conns.size && ['network', 'server-error', 'socket-error', 'socket-closed'].includes(e.type)) h.error('Could not reach the matchmaking broker (' + e.type + ')'); });
  }
  send(cid, str) { const c = this.conns.get(cid); if (c && c.open) c.send(str); }
  broadcast(d) { for (const c of this.conns.values()) if (c.open) c.send(d); }
  close() { this.peer.destroy(); }
}
class PeerClient {
  constructor(code, h) {
    const p = this.peer = new window.Peer();
    p.on('open', () => { const c = this.conn = p.connect('hogwar-' + code, { reliable: true }); c.on('open', () => h.open()); c.on('data', d => h.msg(toAB(d))); c.on('close', () => h.close()); c.on('error', () => h.close()); });
    p.on('error', e => { if (e.type === 'peer-unavailable') h.error('No match found with that code'); else h.close(); });
  }
  send(str) { if (this.conn && this.conn.open) this.conn.send(str); }
  close() { this.peer.destroy(); }
}

// ---------- snapshot codec ----------
const SNAP = 1 + 8 + 200 * 11 + 4 * 39 + 4 * 42 + 8 * 13 + 1 + 12 * 16 + 1;
const HPM = { hull: 600, trackL: 160, trackR: 160, gun: 130, engine: 220 }, HK = ['hull', 'trackL', 'trackR', 'gun', 'engine'];
function encode() {
  const buf = new ArrayBuffer(SNAP), d = new DataView(buf); let o = 0;
  const u8 = v => d.setUint8(o++, v), f32 = v => { d.setFloat32(o, v); o += 4; }, i16 = v => { d.setInt16(o, clamp(Math.round(v), -32767, 32767)); o += 2; };
  u8(1); d.setFloat64(o, S.time); o += 8;
  for (const s of S.soldiers) {
    i16(s.x * 50); i16(s.y * 50); i16(s.z * 50); u8(((s.yaw % 6.2832 + 6.2832) % 6.2832) * 40.58 & 255); d.setInt8(o++, clamp(s.pitch * 80, -127, 127));
    u8((s.alive ? 1 : 0) | (s.crouch ? 2 : 0) | (s.mask ? 4 : 0) | ((s.weapon & 3) << 3) | (s.hidden ? 32 : 0) | (s.gone ? 64 : 0) | (s.ctrl ? 128 : 0)); u8(clamp(Math.ceil(s.hp), 0, 255)); u8(Math.max(0, s.lives));
  }
  for (const k of S.tanks) { f32(k.x); f32(k.y); f32(k.z); f32(k.yaw); f32(k.pitch); f32(k.roll); f32(k.gunYaw); f32(k.gunPitch); for (const c of HK) u8(k.hp[c] / HPM[c] * 255); u8((k.alive ? 1 : 0) | (k.reloadT > 0 ? 2 : 0)); u8(k.user ? k.user.id : 255); }
  for (const p of S.planes) { f32(p.pos.x); f32(p.pos.y); f32(p.pos.z); f32(p.q.x); f32(p.q.y); f32(p.q.z); f32(p.q.w); f32(p.speed); f32(p.thr); u8(clamp(p.hp, 0, 255)); u8((p.alive ? 1 : 0) | (p.onG ? 2 : 0) | (p.engDead ? 4 : 0)); u8(p.user ? p.user.id : 255); u8(p.bombs); d.setUint16(o, p.ammo); o += 2; }
  for (const m of S.mgs) { f32(m.yaw); f32(m.pitch); u8(m.ammo); u8(clamp(m.heat * 2.5, 0, 255)); u8(clamp(m.hp, 0, 255)); u8((m.alive ? 1 : 0) | (m.over ? 2 : 0) | (m.reloadT > 0 ? 4 : 0)); u8(m.user ? m.user.id : 255); }
  const ng = Math.min(12, S.gas.length); u8(ng); for (let i = 0; i < 12; i++) { const c = S.gas[i] || { x: 0, z: 0, r: 0, life: 0 }; f32(c.x); f32(c.z); f32(c.r); f32(c.life); }
  u8(S.over ? S.winner + 1 : 0);
  return buf;
}
function decode(buf) {
  const d = new DataView(buf); let o = 1; const u8 = () => d.getUint8(o++), f32 = () => { const v = d.getFloat32(o); o += 4; return v; }, i16 = () => { const v = d.getInt16(o); o += 2; return v; };
  const sn = { time: d.getFloat64(o), sol: new Float32Array(1000), sb: new Uint8Array(600), tanks: [], planes: [], mgs: [], gas: [] }; o += 8;
  for (let i = 0; i < 200; i++) { sn.sol[i * 5] = i16() / 50; sn.sol[i * 5 + 1] = i16() / 50; sn.sol[i * 5 + 2] = i16() / 50; sn.sol[i * 5 + 3] = u8() / 40.58; sn.sol[i * 5 + 4] = d.getInt8(o++) / 80; sn.sb[i * 3] = u8(); sn.sb[i * 3 + 1] = u8(); sn.sb[i * 3 + 2] = u8(); }
  for (let i = 0; i < 4; i++) sn.tanks.push({ f: [f32(), f32(), f32(), f32(), f32(), f32(), f32(), f32()], hp: [u8(), u8(), u8(), u8(), u8()], fl: u8(), user: u8() });
  for (let i = 0; i < 4; i++) sn.planes.push({ f: [f32(), f32(), f32(), f32(), f32(), f32(), f32(), f32(), f32()], hp: u8(), fl: u8(), user: u8(), bombs: u8(), ammo: (o += 2, d.getUint16(o - 2)) });
  for (let i = 0; i < 8; i++) sn.mgs.push({ yaw: f32(), pitch: f32(), ammo: u8(), heat: u8() / 2.5, hp: u8(), fl: u8(), user: u8() });
  const ng = u8(); for (let i = 0; i < 12; i++) { const c = { x: f32(), z: f32(), r: f32(), life: f32(), vx: 0, vz: 0 }; if (i < ng) sn.gas.push(c); }
  sn.over = u8();
  return sn;
}

// ---------- host ----------
export class HostNet {
  constructor(code, ui) { this.code = code; this.ui = ui; this.players = new Map(); this.byCid = new Map(); this.evq = []; this.snapT = 0; this.started = false; this.tr = null; this.hostTeam = 0; this.hostReady = false; this.seed = 0; }
  async open() {
    const h = { ready: () => this.ui.ready(), error: m => this.ui.error(m), join: () => { }, leave: cid => this.leave(cid), msg: (cid, d) => this.msg(cid, d) };
    const url = await relayUrl(); this.via = url ? 'relay' : 'peer';
    if (url) this.tr = new WSHost(url, this.code, h); else { await loadPeer(); this.tr = new PeerHost(this.code, h); }
  }
  lobby() { const l = [{ name: G.set.name + ' (host)', team: this.hostTeam, ready: this.hostReady }]; for (const p of this.players.values()) if (p.on) l.push({ name: p.name, team: p.team, ready: p.ready }); return l; }
  pushLobby() { this.tr.broadcast(JSON.stringify({ t: 'lobby', code: this.code, players: this.lobby(), started: this.started })); this.ui.lobby(this.lobby()); }
  allReady() { for (const p of this.players.values()) if (p.on && !p.ready) return false; return true; }
  startMsg(p) { const dead = []; for (const s of W.structs) if (!s.alive) dead.push(s.id); return JSON.stringify({ t: 'start', seed: this.seed, sid: p.sid, team: p.team, sync: { craters: W.craters, dead, time: S.time } }); }
  begin(seed) { this.seed = seed; this.started = true; for (const p of this.players.values()) if (p.on) this.spawn(p); }
  spawn(p) { const s = SIM.claimHuman(p.team, 2, -1); if (!s) return; s.name = p.name; p.sid = s.id; this.tr.send(p.cid, this.startMsg(p)); }
  leave(cid) {
    const p = this.byCid.get(cid); if (!p) return; this.byCid.delete(cid); p.on = false;
    if (this.started && p.sid >= 0) SIM.releaseHuman(S.soldiers[p.sid]); else if (!this.started) this.players.delete(p.token);
    this.pushLobby();
  }
  msg(cid, raw) {
    let m; try { m = JSON.parse(raw); } catch (e) { return; }
    if (m.t === 'hello') {
      let p = this.players.get(m.token);
      if (p) { if (p.cid !== cid) this.byCid.delete(p.cid); p.cid = cid; p.on = true; }
      else { p = { token: m.token, cid, name: String(m.name || 'Pig').slice(0, 16), team: m.team ? 1 : 0, ready: false, on: true, sid: -1, rt: 0 }; this.players.set(m.token, p); }
      this.byCid.set(cid, p);
      if (this.started) { if (p.sid >= 0 && S.soldiers[p.sid].lives >= 0) { const s = S.soldiers[p.sid]; s.ctrl = 2; this.tr.send(cid, this.startMsg(p)); } else this.spawn(p); }
      this.pushLobby(); return;
    }
    const p = this.byCid.get(cid); if (!p) return;
    if (m.t === 'set') { if (!this.started) { p.team = m.team ? 1 : 0; p.ready = !!m.ready; } this.pushLobby(); return; }
    if (m.t === 'ping') { this.tr.send(cid, JSON.stringify({ t: 'pong', c: m.c, time: S.time })); return; }
    if (!this.started || p.sid < 0) return;
    const s = S.soldiers[p.sid]; if (s.ctrl !== 2) return;
    switch (m.t) {
      case 'st': {
        p.rt = m.rt;
        if (s.alive && !s.veh) {
          const [x, y, z] = m.p, d = Math.hypot(x - s.x, z - s.z);
          if (d < 14 && Math.abs(x) < 159 && Math.abs(z) < 159) { s.spd += (clamp(d * 20, 0, 7) - s.spd) * .3; s.x = x; s.y = y; s.z = z; } else this.tr.send(cid, JSON.stringify({ t: 'tp', p: [s.x, s.y, s.z] }));
          s.yaw = m.yw; s.pitch = m.pt; s.crouch = m.f & 1; s.weapon = m.w & 3;
        }
        s.mask = !!(m.f & 2);
        if (s.veh && m.vi && m.vi.k === s.veh.kind) { const k = m.vi.k; delete m.vi.k; Object.assign(s.veh.inp, m.vi); m.vi.k = k; }
        break;
      }
      case 'fire': if (s.alive && !s.veh && (m.w === 0 || m.w === 1) && Math.hypot(m.o[0] - s.x, m.o[2] - s.z) < 4) { const l = Math.hypot(...m.d) || 1; SIM.fireShot(s, m.w, m.o[0], m.o[1], m.o[2], m.d[0] / l, m.d[1] / l, m.d[2] / l, SIM.histAt(m.rt)); } break;
      case 'gren': if (s.alive && !s.veh) { const l = Math.hypot(...m.v), k = l > 22 ? 22 / l : 1; SIM.throwGrenade(s, s.x, s.y + 1.6, s.z, m.v[0] * k, m.v[1] * k, m.v[2] * k); } break;
      case 'melee': if (s.alive && !s.veh) SIM.melee(s); break;
      case 'int': V.interact(s); break;
    }
  }
  queue(e) { if (this.started) this.evq.push(e); }
  tick(dt) {
    if (!this.started || !this.byCid.size) { this.evq.length = 0; return; }
    this.snapT -= dt; if (this.snapT > 0) return; this.snapT = 1 / 15;
    if (this.evq.length) { this.tr.broadcast(JSON.stringify({ t: 'ev', l: this.evq })); this.evq.length = 0; }
    this.tr.broadcast(encode());
  }
  close() { if (this.tr) this.tr.close(); }
}

// ---------- client ----------
export class ClientNet {
  constructor(code, team, ui) { this.code = code; this.team = team; this.ui = ui; this.snaps = []; this.off = null; this.sid = -1; this.sendT = 0; this.pingT = 0; this.rtt = 0; this.rt = 0; this.tries = 0; this.closed = false; this.inGame = false; this.ready = false; }
  async open() {
    const h = { open: () => { this.tries = 0; this.send({ t: 'hello', name: G.set.name, token: token(), team: this.team }); this.ui.status('Connected'); }, msg: d => this.msg(d), error: m => { this.ui.error(m); }, close: () => this.lost() };
    const url = await relayUrl();
    if (url) this.tr = new WSClient(url, this.code, h); else { await loadPeer(); this.tr = new PeerClient(this.code, h); }
  }
  lost() {
    if (this.closed) return;
    if (this.tries++ > 25) { this.ui.error('Connection lost'); return; }
    this.ui.status('Connection lost — reconnecting…'); try { this.tr.close(); } catch (e) { }
    setTimeout(() => { if (!this.closed) this.open().catch(() => this.lost()); }, 2000);
  }
  send(o) { if (this.tr) this.tr.send(JSON.stringify(o)); }
  setLobby(team, ready) { this.team = team; this.ready = ready; this.send({ t: 'set', team, ready }); }
  msg(d) {
    if (typeof d !== 'string') { if (!this.inGame) return; const sn = decode(d), est = sn.time - performance.now() / 1000; this.off = this.off === null ? est : Math.abs(est - this.off) > 1 ? est : this.off + (est - this.off) * .08; this.snaps.push(sn); if (this.snaps.length > 4) this.snaps.shift(); return; }
    const m = JSON.parse(d);
    if (m.t === 'lobby') this.ui.lobby(m.players, m.code);
    else if (m.t === 'start') { this.sid = m.sid; this.team = m.team; this.snaps = []; this.off = null; this.inGame = true; this.ui.start(m); this.ui.status(''); }
    else if (m.t === 'ev') { if (this.inGame) for (const e of m.l) this.ui.event(e); }
    else if (m.t === 'pong') this.rtt = performance.now() - m.c;
    else if (m.t === 'tp') { const s = S.soldiers[this.sid]; if (s) { s.x = m.p[0]; s.y = m.p[1]; s.z = m.p[2]; } }
  }
  // apply interpolated world state
  step(dt) {
    const n = this.snaps.length; if (!n) return;
    const now = performance.now() / 1000; this.rt = now + this.off - .12;
    let a = this.snaps[0], b = this.snaps[n - 1];
    for (let i = 0; i < n - 1; i++) if (this.snaps[i].time <= this.rt && this.snaps[i + 1].time >= this.rt) { a = this.snaps[i]; b = this.snaps[i + 1]; }
    if (this.rt <= a.time) b = a; if (this.rt >= b.time) a = b;
    const f = b.time > a.time ? clamp((this.rt - a.time) / (b.time - a.time), 0, 1) : 0, L = this.snaps[n - 1], sdt = Math.max(.02, b.time - a.time);
    for (const s of S.soldiers) s.veh = null;
    const apV = (list, src, fn) => list.forEach((v, i) => { const x = a[src][i], y = b[src][i], l = L[src][i]; fn(v, x, y, l); v.user = l.user < 200 ? S.soldiers[l.user] : null; if (v.user) v.user.veh = v; });
    apV(S.tanks, 'tanks', (k, x, y, l) => {
      const px = k.x, pz = k.z, pyw = k.yaw;
      k.x = x.f[0] + (y.f[0] - x.f[0]) * f; k.y = x.f[1] + (y.f[1] - x.f[1]) * f; k.z = x.f[2] + (y.f[2] - x.f[2]) * f; k.yaw = x.f[3] + angd(x.f[3], y.f[3]) * f; k.pitch = y.f[4]; k.roll = y.f[5]; k.gunYaw = x.f[6] + (y.f[6] - x.f[6]) * f; k.gunPitch = y.f[7];
      HK.forEach((c, j) => k.hp[c] = l.hp[j] / 255 * HPM[c]); k.alive = !!(l.fl & 1); k.reloadT = l.fl & 2 ? 1 : 0;
      const mv = (k.x - px) * Math.sin(k.yaw) + (k.z - pz) * Math.cos(k.yaw), tw = angd(pyw, k.yaw) * 1.5; k.speed = mv / Math.max(dt, .001); k.phL += mv - tw; k.phR += mv + tw;
    });
    apV(S.planes, 'planes', (p, x, y, l) => {
      p.pos.set(x.f[0] + (y.f[0] - x.f[0]) * f, x.f[1] + (y.f[1] - x.f[1]) * f, x.f[2] + (y.f[2] - x.f[2]) * f); p.q.set(x.f[3], x.f[4], x.f[5], x.f[6]); _qb.set(y.f[3], y.f[4], y.f[5], y.f[6]); p.q.slerp(_qb, f);
      p.x = p.pos.x; p.y = p.pos.y; p.z = p.pos.z; p.speed = y.f[7]; p.thr = y.f[8]; p.hp = l.hp; p.alive = !!(l.fl & 1); p.onG = !!(l.fl & 2); p.engDead = !!(l.fl & 4); p.bombs = l.bombs; p.ammo = l.ammo;
    });
    apV(S.mgs, 'mgs', (m, x, y, l) => { if (l.user !== this.sid) { m.yaw = x.yaw + angd(x.yaw, y.yaw) * f; m.pitch = y.pitch; } m.ammo = l.ammo * (l.ammo === 255 ? 250 / 255 : 1); m.heat = l.heat; m.hp = l.hp; m.alive = !!(l.fl & 1); m.over = !!(l.fl & 2); m.reloadT = l.fl & 4 ? 1 : 0; });
    for (let i = 0; i < 200; i++) {
      const s = S.soldiers[i], fl = L.sb[i * 3], me = i === this.sid, alive = !!(fl & 1), hp = L.sb[i * 3 + 1];
      if (hp < s.hp - .5 && alive) s.hurtT = .4;
      if (alive && !s.alive) { s.deadT = 0; s.spin = 0; }
      s.alive = alive; s.hp = hp; s.lives = L.sb[i * 3 + 2]; s.hidden = !!(fl & 32); s.gone = !!(fl & 64); s.ctrl = fl & 128 ? (me ? 1 : 2) : 0;
      if (!alive) s.deadT += dt;
      if (me && alive && !s.veh) continue;
      const k = i * 5, x = a.sol[k] + (b.sol[k] - a.sol[k]) * f, y = a.sol[k + 1] + (b.sol[k + 1] - a.sol[k + 1]) * f, z = a.sol[k + 2] + (b.sol[k + 2] - a.sol[k + 2]) * f;
      s.spd += (Math.hypot(b.sol[k] - a.sol[k], b.sol[k + 2] - a.sol[k + 2]) / sdt - s.spd) * .2;
      s.x = x; s.y = y; s.z = z; if (me) continue;
      s.yaw = a.sol[k + 3] + angd(a.sol[k + 3], b.sol[k + 3]) * f; s.pitch = b.sol[k + 4]; s.crouch = fl & 2 ? 1 : 0; s.mask = !!(fl & 4); s.weapon = (fl >> 3) & 3;
    }
    S.gas = L.gas; S.time = this.rt;
    const me = S.soldiers[this.sid];
    if (me) me.inGas = me.alive && !me.hidden && S.gas.length > 0 && SIM.gasAt(me.x, me.y, me.z);
    SIM.stepProj(dt, false);
    this.sendT -= dt;
    if (this.sendT <= 0 && me) {
      this.sendT = .05; const v = me.veh; let vi = null; if (v) { vi = { k: v.kind, ...v.inp }; for (const key in vi) if (typeof vi[key] === 'number') vi[key] = r2(vi[key]); }
      this.send({ t: 'st', p: [r2(me.x), r2(me.y), r2(me.z)], yw: r2(me.yaw), pt: r2(me.pitch), f: (me.crouch ? 1 : 0) | (me.mask ? 2 : 0), w: me.weapon, rt: r2(this.rt), vi });
      if (v && v.kind === 'plane') v.inp.bomb = false;
    }
    this.pingT -= dt; if (this.pingT <= 0) { this.pingT = 2; this.send({ t: 'ping', c: performance.now() }); }
  }
  // world-mutating part of a host event (visuals are handled by the presenter)
  apply(e) {
    const s = e.id !== undefined ? S.soldiers[e.id] : null;
    switch (e.e) {
      case 'x': if (e.cr) SIM_crater(e.p[0], e.p[2], e.cr, e.cd); if (e.k === 1 || e.k === 2) { let b = -1, bd = 64; S.proj.forEach((p, i) => { const d = (p.x - e.p[0]) ** 2 + (p.z - e.p[2]) ** 2; if (p.k === e.k && d < bd) { bd = d; b = i; } }); if (b >= 0) S.proj.splice(b, 1); } break;
      case 'col': SIM_collapse(e.p[0], e.p[1], e.p[2]); break;
      case 'sd': killStruct(W.structs[e.id]); break;
      case 'd': if (s) { s.alive = false; s.deadT = 0; s.fall = e.f; s.rag = e.g; s.lives = e.l; s.spin = 0; s.spinV = Math.hypot(...e.imp) > 4.5 ? 5 : 0; } break;
      case 'r': if (s) { s.alive = true; s.hp = 100; s.gren = 2; if (e.id === this.sid) { s.x = e.p[0]; s.y = e.p[1]; s.z = e.p[2]; s.vy = 0; s.mask = false; s.crouch = 0; } } break;
      case 'p': S.proj.push({ k: e.k, x: e.p[0], y: e.p[1], z: e.p[2], vx: e.v[0], vy: e.v[1], vz: e.v[2], fuse: e.f, team: 0, by: -1 }); break;
      case 'end': S.over = true; S.winner = e.w; break;
    }
  }
  close() { this.closed = true; if (this.tr) this.tr.close(); }
}
import * as THREE from 'three';
import { crater as SIM_crater, collapse as SIM_collapse } from './world.js';
const _qb = new THREE.Quaternion();
