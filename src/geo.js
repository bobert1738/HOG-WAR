import * as THREE from 'three';
const _v = new THREE.Vector3(), _nm = new THREE.Matrix3(), _e = new THREE.Euler(), _q = new THREE.Quaternion();

// Matrix from position / euler / scale.
export function M(x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) {
  return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)).clone(), new THREE.Vector3(sx, sy, sz));
}
// Merge [geometry, matrix|null, [r,g,b], mottle] parts into one vertex-coloured geometry.
export function merge(parts) {
  let n = 0;
  const gs = parts.map(p => { const g = p[0].index ? p[0].toNonIndexed() : p[0]; n += g.attributes.position.count; return g; });
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 3);
  let o = 0;
  parts.forEach((p, k) => {
    const g = gs[k], m = p[1], gc = p[2] ? null : g.attributes.color, c = p[2] || [1, 1, 1], mot = p[3] || 0, P = g.attributes.position, Nn = g.attributes.normal;
    if (m) _nm.getNormalMatrix(m);
    for (let i = 0; i < P.count; i++, o++) {
      _v.fromBufferAttribute(P, i); if (m) _v.applyMatrix4(m);
      pos[o * 3] = _v.x; pos[o * 3 + 1] = _v.y; pos[o * 3 + 2] = _v.z;
      const f = 1 + (Math.sin(_v.x * 91.7 + _v.y * 57.3 + _v.z * 73.1) * 0.5 + Math.sin(_v.y * 133.1 + _v.z * 29.9) * 0.5) * mot;
      if (gc) { col[o * 3] = gc.getX(i); col[o * 3 + 1] = gc.getY(i); col[o * 3 + 2] = gc.getZ(i); } else { col[o * 3] = c[0] * f; col[o * 3 + 1] = c[1] * f; col[o * 3 + 2] = c[2] * f; }
      _v.fromBufferAttribute(Nn, i); if (m) _v.applyMatrix3(_nm).normalize();
      nor[o * 3] = _v.x; nor[o * 3 + 1] = _v.y; nor[o * 3 + 2] = _v.z;
    }
  });
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return out;
}
export function canvasTex(size, draw, repeat = true) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
export function grainTex(size, lo, hi, blobs = 0, seams = 0) {
  return canvasTex(size, (g, s) => {
    const d = g.createImageData(s, s);
    for (let i = 0; i < s * s; i++) { const v = (lo + Math.random() * (hi - lo)) * 255; d.data[i * 4] = d.data[i * 4 + 1] = d.data[i * 4 + 2] = v; d.data[i * 4 + 3] = 255; }
    g.putImageData(d, 0, 0);
    for (let i = 0; i < blobs; i++) { g.fillStyle = `rgba(${Math.random() < 0.5 ? 0 : 255},${Math.random() < 0.5 ? 0 : 255},${Math.random() * 80 | 0},0.05)`; g.beginPath(); g.arc(Math.random() * s, Math.random() * s, 4 + Math.random() * 26, 0, 7); g.fill(); }
    g.strokeStyle = 'rgba(0,0,0,0.35)'; g.lineWidth = 2;
    for (let i = 0; i < seams; i++) { const y = (i + 0.5) * s / seams; g.beginPath(); g.moveTo(0, y); g.lineTo(s, y); g.stroke(); }
  });
}
