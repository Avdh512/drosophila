#!/usr/bin/env node
// flyfootball/tools/build_full_map.mjs — bake the full MaleCNS v1.0 soma map
// (166,700 neurons, 25,582,938 edges in the source graph) into a compact binary
// the browser can draw. Input: ../flycns/neurons.json.gz or the fly-lab soma
// dump. Output: flyfootball/assets/neurons-full.bin + full-map-meta.json.
//
// Record: x u16, y u16, z u16, superclass u8, neurotransmitter u8.
// 0xFFFF coordinates mean "no soma position".
//
//   node flyfootball/tools/build_full_map.mjs [path-to-neurons.json.gz]

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const input = process.argv[2] || path.join(path.resolve(root, '..'), 'flycns', 'neurons.json.gz');
const outDir = path.resolve(here, '..', 'assets');
fs.mkdirSync(outDir, { recursive: true });

if (!fs.existsSync(input)) {
  console.error(`missing input: ${input}`);
  process.exit(1);
}
const raw = zlib.gunzipSync(fs.readFileSync(input));
const rows = JSON.parse(raw.toString('utf8'));
console.log('neurons', rows.length);

const supClasses = [];
const nts = [];
const records = [];
const BOUNDS = { min: [2468, 4758, 10154], max: [93668, 68996, 134531] };
const norm = (v, lo, hi) => Math.max(0, Math.min(65534, Math.round(((v - lo) / (hi - lo || 1)) * 65534)));
for (const r of rows) {
  // [bodyId, type, superclass, side, neurotransmitter, fastCurrent?, [x,y,z]]
  const sup = r[2] || 'unknown';
  const nt = r[4] || 'unknown';
  if (!supClasses.includes(sup)) supClasses.push(sup);
  if (!nts.includes(nt)) nts.push(nt);
  const p = r[6];
  records.push({
    sup: supClasses.indexOf(sup),
    nt: nts.indexOf(nt),
    x: p ? norm(p[0], BOUNDS.min[0], BOUNDS.max[0]) : 0xffff,
    y: p ? norm(p[1], BOUNDS.min[1], BOUNDS.max[1]) : 0xffff,
    z: p ? norm(p[2], BOUNDS.min[2], BOUNDS.max[2]) : 0xffff,
  });
}
const buf = Buffer.alloc(12 + records.length * 10);
buf.write('FFC1', 0, 'ascii');
buf.writeUInt32LE(records.length, 4);
buf.writeUInt32LE(0, 8);
let o = 12;
let withSoma = 0;
for (const rec of records) {
  buf.writeUInt16LE(rec.x, o); buf.writeUInt16LE(rec.y, o + 2); buf.writeUInt16LE(rec.z, o + 4);
  buf.writeUInt8(rec.sup, o + 6); buf.writeUInt8(rec.nt, o + 7);
  if (rec.x !== 0xffff) withSoma++;
  o += 10;
}
fs.writeFileSync(path.join(outDir, 'neurons-full.bin'), buf);
fs.writeFileSync(path.join(outDir, 'full-map-meta.json'), JSON.stringify({
  dataset: 'MaleCNS v1.0',
  license: 'CC BY 4.0 — FlyEM / HHMI Janelia, University of Cambridge, MRC LMB, Google Research',
  neurons: records.length,
  withSoma,
  edges: 25582938,
  synapses: 124177617,
  superclasses: supClasses,
  neurotransmitters: nts,
  bounds: BOUNDS,
  normalized: 'coordinates are 0..65534 mapped into bounds; 65535 = no soma',
  source: input,
  note: 'Positions are the real soma coordinates. The full 25.58M-edge table is ~92 MB packed and is not bundled; the live circuit is the real 720-neuron subgraph.',
}, null, 2));
console.log('wrote', path.join(outDir, 'neurons-full.bin'), `${(buf.length / 1e6).toFixed(2)} MB`, 'withSoma', withSoma);
