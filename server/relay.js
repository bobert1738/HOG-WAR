// HOG WAR relay + static server.  Usage: npm install && npm start  (PORT env optional, default 8080)
// Serves the game and relays messages between a host browser and its clients, keyed by 6-character room code.
const http = require('http'), fs = require('fs'), path = require('path');
const { WebSocketServer } = require('ws');
const ROOT = path.join(__dirname, '..'), PORT = process.env.PORT || 8080;
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.md': 'text/plain' };
const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  let u = decodeURIComponent(req.url.split('?')[0]);
  if (u === '/relay-info') { res.setHeader('Content-Type', 'application/json'); return res.end('{"hogwar":1}'); }
  if (u === '/') u = '/index.html';
  const f = path.normalize(path.join(ROOT, u));
  if (!f.startsWith(ROOT) || f.includes('node_modules')) { res.statusCode = 403; return res.end(); }
  fs.readFile(f, (e, d) => { if (e) { res.statusCode = 404; return res.end('not found'); } res.setHeader('Content-Type', MIME[path.extname(f)] || 'application/octet-stream'); res.end(d); });
});
const rooms = new Map(), wss = new WebSocketServer({ server, path: '/relay', maxPayload: 1 << 20 });
wss.on('connection', ws => {
  let room = null, cid = null, isHost = false;
  ws.on('message', (data, bin) => {
    if (!room) {
      let m; try { m = JSON.parse(data.toString()); } catch (e) { return ws.close(); }
      const code = String(m.code || '').toUpperCase().slice(0, 6);
      if (m.op === 'host') {
        if (rooms.has(code)) return ws.send(JSON.stringify({ op: 'err', msg: 'Room code already in use' }));
        room = { host: ws, clients: new Map() }; rooms.set(code, room); room.code = code; isHost = true; ws.send('{"op":"ok"}');
      } else if (m.op === 'join') {
        const r = rooms.get(code); if (!r) return ws.send(JSON.stringify({ op: 'err', msg: 'No match found with that code' }));
        if (r.clients.size >= 15) return ws.send(JSON.stringify({ op: 'err', msg: 'Match is full' }));
        room = r; cid = Math.random().toString(36).slice(2, 10); room.clients.set(cid, ws); ws.send('{"op":"ok"}'); room.host.send(JSON.stringify({ op: 'join', cid }));
      }
      return;
    }
    if (isHost) {
      if (bin) { for (const c of room.clients.values()) if (c.readyState === 1) c.send(data, { binary: true }); return; }
      let m; try { m = JSON.parse(data.toString()); } catch (e) { return; }
      if (m.to === '*') { for (const c of room.clients.values()) if (c.readyState === 1) c.send(m.d); }
      else { const c = room.clients.get(m.to); if (c && c.readyState === 1) c.send(m.d); }
    } else if (room.host.readyState === 1) room.host.send(JSON.stringify({ from: cid, d: data.toString() }));
  });
  ws.on('close', () => {
    if (!room) return;
    if (isHost) { for (const c of room.clients.values()) c.close(); rooms.delete(room.code); }
    else { room.clients.delete(cid); if (room.host.readyState === 1) room.host.send(JSON.stringify({ op: 'leave', cid })); }
  });
  ws.on('error', () => { });
});
server.listen(PORT, () => console.log('HOG WAR running at http://localhost:' + PORT));
