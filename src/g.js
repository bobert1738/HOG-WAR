// Shared global state. G = app/render state, S = simulation state.
export const G = {
  mode: 'menu', isClient: false, running: false, paused: false,
  locals: [], ev: [], scene: null, renderer: null, frame: 0, act: null, net: null,
  q: { part: 1, shadows: true, shadowSize: 2048, px: 1, rain: true, far: 520, tStep: 1 },
  set: { quality: 'high', sens: 1, invertFly: false, subs: true, vol: 0.8, relay: '', name: 'Pig', scope: false, split: 'h' }
};
export const S = {
  soldiers: [], mgs: [], tanks: [], planes: [], proj: [], gas: [], pend: [], timers: [],
  time: 0, over: false, winner: -1, cmd: [{}, {}], hist: []
};
export const ev = o => { G.ev.push(o); };
