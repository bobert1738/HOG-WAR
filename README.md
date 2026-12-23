# HOG WAR — WWI Trench Warfare Simulator

A first-person, 100-versus-100 trench battle fought entirely by anthropomorphic pigs. It runs in the browser (three.js, no build step, all assets generated in code).

**Play:** enable GitHub Pages for this repo (Settings → Pages → Deploy from branch → `main` / root) and open the Pages URL, or run it locally:

```
npm install
npm start          # http://localhost:8080  (also starts the multiplayer relay)
```

Any static file server works for single-player and split-screen.

## What is in the game

- **200 soldiers at once**, every one a pig in a jacket and harness (Red Team: white fatigues, Blue Team: black). 199 are AI in single-player.
- **Two trench systems** across a narrow no-man's-land: zig-zag fire trenches, support and communication trenches, roofed underground bunkers (respawn points), sandbags, barbed wire, barricades, ruined buildings, plank bridges, a command post, hangars and airfields.
- **Weapons:** bolt-action rifle (iron sights or scope, toggle any time), pistol, stick grenades and a sharpened strip of bacon for melee. Recoil, bolt cycling, reloads, bullet impacts.
- **Mounted machine guns** (four per side) with belts, overheating, reloads; usable by players and AI. Destroyed guns are re-emplaced after a while.
- **Tanks** (two per side): first-person through a vision slit, cannon and machine gun, animated tracks, separate hull / left track / right track / gun / engine damage.
- **Biplanes** (two per side): take off from the airfield, bank, climb, dive, stall, land, strafe, bomb and dogfight; damaged aircraft smoke, lose power and crash into the battlefield.
- **Artillery** falls for the whole battle and intensifies over time. **Gas attacks** arrive with a siren; you put your mask on yourself (restricted view, muffled sound, breathing).
- **Destruction is gameplay:** the ground is a deformable heightmap rebuilt in chunks. Shells leave permanent craters, trench walls slump and fill in, revetments and bunker supports fail, every structure can be destroyed, and all of it changes cover, lines of fire and movement.
- **AI:** soldiers hold firing positions, peek and duck, relocate, re-man guns, crew tanks and aircraft, throw grenades, mask up for gas, take cover from incoming shells and shoot at aircraft. Commanders order mass over-the-top charges with a preparatory barrage, whistles and shouted orders.
- **Rules:** every pig has 10 lives and respawns in its bunker; a pig with no lives left is gone for good; the side that eliminates the other wins. Minimal HUD, instant restart and faction change.
- **Modes:** Single Player, Host Online Match / Join by Code (six-character room codes, lobby, ready-up, AI fills empty slots), and two-player Local Split-Screen (top/bottom or side by side).
- **Settings:** Low / Medium / High graphics, sensitivity, volume, subtitles, flight inversion. Touch controls appear automatically on phones.

## Controls

| | Keyboard + mouse | Gamepad |
|---|---|---|
| Move / look | WASD / mouse | left stick / right stick |
| Fire / aim | LMB / RMB | RT / LT |
| Sprint, crouch, jump | Shift, C, Space | L3, B, A |
| Reload | R | X |
| Rifle, pistol, grenade, bacon | 1 2 3 4 (wheel cycles) | Y cycles |
| Quick stab / quick grenade | F / Q | RB / LB |
| Scope on/off | T | D-pad down |
| Gas mask | G | D-pad up |
| Mount gun, board or leave vehicle | E | X |
| Pause | Esc | Start |

Tank: W/S drive, A/D steer, mouse aims the gun, LMB cannon, RMB machine gun.
Biplane: W/S throttle, mouse pitch and roll, A/D rudder, LMB guns, Space drops a bomb. You can only climb out on the ground.
One tank and one aircraft per side are held back for human players for the first 90 seconds.

## Online play

The host's browser runs the authoritative battle; other players send inputs, predict their own soldier and interpolate everything else from 15 Hz binary snapshots plus a reliable event stream (shots, explosions, craters, structure destruction, deaths, callouts). Rifle and pistol hits are lag-compensated against rewound positions. Disconnected players are replaced by AI and get their soldier back when they reconnect automatically.

Two transports, chosen automatically:

1. **Peer-to-peer (default on GitHub Pages):** WebRTC data channels brokered by the public PeerJS server. Nothing to set up. Some strict networks block peer-to-peer connections.
2. **Relay server:** `npm start` serves the game and a WebSocket relay (`server/relay.js`). Deploy that anywhere that runs Node and either play from that address or paste its URL into Settings → Relay server URL.

Keep the host's tab in the foreground: browsers throttle background tabs, which stalls the battle for everyone.

## Honest limitations

The brief asked for photorealism. This is a from-scratch browser game with procedural assets, so these are the compromises and what stands in for each:

- **Look:** physically based materials, dynamic shadows, fog, rain, volumetric-style smoke and dirt, but the models are built from primitives. It is gritty, not photoreal. Pigs have snouts, ears, jowls, trotters and tails but no facial animation.
- **Animation and ragdolls:** walk, aim, crouch, swing and death are procedural. Dead pigs are thrown, tumble and settle on the terrain; this is not jointed rigid-body ragdoll physics.
- **Destruction:** terrain is a heightmap, so no overhangs or tunnels; bunkers are deep pits with destructible concrete roofs. Buildings and bridges break block by block.
- **Uniform damage** is a progressive blood/mud tint on the jacket, and blood stains the ground; there are no per-hit decals.
- **Tank interior** is a vision-slit view with gauges in the HUD, not a modelled cabin.
- **Audio** is synthesised in code. Callouts are a positional shout plus the browser's speech synthesis (scaled by distance, voice depends on the device), with optional subtitles.
- **AI pilots** do not land, AI crews are assigned to free vehicles instantly rather than walking to them, and AI pilots crash fairly often.
- **Networking trust model:** built for private matches with friends. Movement and small-arms ammunition are client-side with loose host validation. Remote players' vehicles are simulated on the host, so they feel the connection's latency.

## Testing status

Exercised in headless Chrome with software rendering: fifteen-minute simulated battles without errors, all vehicle types driven through the player code path, split-screen rendering, touch layout, match end and restart, and a two-browser online match over both transports (lobby, snapshot sync, identical terrain after shelling, client actions, reconnect).

Not yet verified: real GPUs and phones (frame rate), physical gamepads, mouse-look and mouse-button input under pointer lock, online play across the real internet or with more than two players.

## Layout

```
index.html        menus, HUD, styles
src/world.js      terrain, trench layout, structures, ray marching
src/sim.js        rules, ballistics, explosions, artillery, gas, commanders
src/ai.js         infantry, gunner, tank and pilot behaviour
src/vehicles.js   machine guns, tanks, biplanes
src/soldiers.js   instanced pig rendering and animation
src/player.js     input devices, camera, viewmodels, HUD
src/fx.js         particles, tracers, debris, rain
src/audio.js      synthesised sound
src/net.js        host/client protocol and transports
server/relay.js   static server + WebSocket relay
vendor/           three.js and PeerJS (MIT)
```
