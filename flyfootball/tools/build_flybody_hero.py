#!/usr/bin/env python3
"""Build a browser-loadable hero rig from the real TuragaLab/flybody mesh pack.

Inputs:
  assets/flybody-fruitfly.xml   (Apache-2.0)
  assets/flybody/*.msh          (actual flybody meshes, triangle-soup positions)

Output:
  assets/flybody-hero.bin       Float32 triangle positions per part
  assets/flybody-hero.json      body hierarchy + part offsets + rest transforms

The MuJoCo 60+ DoF model is not executed in the browser. This bakes the real
meshes and body hierarchy; JS animates the leg groups with the six-leg gait.
"""
import json, os, struct
import xml.etree.ElementTree as ET
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
XML = os.path.join(ROOT, 'assets', 'flybody-fruitfly.xml')
MESH_DIR = os.path.join(ROOT, 'assets', 'flybody')
OUT_BIN = os.path.join(ROOT, 'assets', 'flybody-hero.bin')
OUT_JSON = os.path.join(ROOT, 'assets', 'flybody-hero.json')

def qmat(q):
    if not q:
        return np.eye(4)
    w, x, y, z = q
    n = w*w + x*x + y*y + z*z
    if n == 0:
        return np.eye(4)
    s = 2.0 / n
    xx, yy, zz = x*x*s, y*y*s, z*z*s
    xy, xz, yz = x*y*s, x*z*s, y*z*s
    wx, wy, wz = w*x*s, w*y*s, w*z*s
    m = np.eye(4)
    m[:3, :3] = [
        [1-(yy+zz), xy-wz, xz+wy],
        [xy+wz, 1-(xx+zz), yz-wx],
        [xz-wy, yz+wx, 1-(xx+yy)],
    ]
    return m

def tmat(pos):
    m = np.eye(4)
    if pos:
        m[:3, 3] = pos
    return m

def parse_vec(s):
    return [float(v) for v in s.split()] if s else None

def read_msh(path):
    b = open(path, 'rb').read()
    if len(b) < 12:
        return np.zeros((0, 3), dtype=np.float32)
    # MuJoCo .msh build assets here are triangle-soup positions: 9 floats/tri.
    n = (len(b) - 12) // 36
    a = np.frombuffer(b, dtype='<f4', offset=12, count=n * 9).reshape(n * 3, 3)
    return a.astype(np.float32) * 0.1  # XML <mesh scale="0.1 0.1 0.1"/>

def main():
    root = ET.parse(XML).getroot()
    meshes = {}
    for m in root.findall('./asset/mesh'):
        name, file = m.get('name'), m.get('file')
        if name and file:
            meshes[name] = file
    world = root.find('worldbody')
    parts = []
    bodies = []
    body_by_el = {}

    def walk(el, parent=None, world_mat=None):
        if el.tag != 'body':
            return
        name = el.get('name') or 'body'
        pos = parse_vec(el.get('pos')) or [0, 0, 0]
        quat = parse_vec(el.get('quat')) or [1, 0, 0, 0]
        local = tmat(pos) @ qmat(quat)
        world_m = (world_mat if world_mat is not None else np.eye(4)) @ local
        joints = []
        for j in el.findall('joint'):
            joints.append({
                'name': j.get('name'), 'axis': parse_vec(j.get('axis')) or [0, 0, 1],
                'range': parse_vec(j.get('range')) or [-0.5, 0.5],
            })
        body = {'name': name, 'parent': parent, 'pos': pos, 'quat': quat, 'joints': joints, 'parts': []}
        body_by_el[el] = body
        bodies.append(body)
        for g in el.findall('geom'):
            mesh_name = g.get('mesh')
            if not mesh_name or mesh_name not in meshes:
                continue
            file = meshes[mesh_name].replace('.obj', '.msh')
            path = os.path.join(MESH_DIR, file)
            if not os.path.exists(path):
                continue
            verts = read_msh(path)
            if not len(verts):
                continue
            gm = tmat(parse_vec(g.get('pos'))) @ qmat(parse_vec(g.get('quat')))
            verts = (verts @ gm[:3, :3].T + gm[:3, 3]).astype(np.float32)
            body['parts'].append({'mesh': mesh_name, 'verts': verts})
        for c in el:
            walk(c, name, world_m)

    for c in world:
        walk(c, None, np.eye(4))

    # global bbox from world transforms
    lo = np.array([1e9, 1e9, 1e9]); hi = -lo
    for body in bodies:
        m = np.eye(4)
        chain = []
        cur = body
        while cur:
            chain.append(cur)
            cur = next((b for b in bodies if b['name'] == cur['parent']), None) if cur['parent'] else None
        for cur in reversed(chain):
            m = m @ tmat(cur['pos']) @ qmat(cur['quat'])
        for p in body['parts']:
            v = p['verts']
            if len(v):
                lo = np.minimum(lo, v.min(0) @ m[:3, :3].T + m[:3, 3])
                hi = np.maximum(hi, v.max(0) @ m[:3, :3].T + m[:3, 3])
    size = hi - lo
    scale = 1.15 / max(float(size.max()), 1e-6)

    colors = {
        'thorax': [0.62, 0.38, 0.18], 'head': [0.55, 0.30, 0.14],
        'abdomen': [0.70, 0.43, 0.20], 'wing': [0.80, 0.92, 0.95, 0.32],
        'coxa': [0.55, 0.33, 0.15], 'femur': [0.58, 0.35, 0.16],
        'tibia': [0.60, 0.36, 0.17], 'tarsus': [0.48, 0.28, 0.12],
        'claw': [0.22, 0.15, 0.08],
    }
    manifest_parts = []
    blob = bytearray()
    for body in bodies:
        for p in body['parts']:
            n = p['verts'].astype('<f4').tobytes()
            off = len(blob)
            blob += n
            base = body['name']
            key = next((k for k in colors if k in base or k in p['mesh']), 'thorax')
            manifest_parts.append({
                'body': body['name'], 'mesh': p['mesh'], 'offset': off,
                'count': len(p['verts']), 'color': colors[key],
            })

    with open(OUT_BIN, 'wb') as f:
        f.write(b'FFB1')
        f.write(struct.pack('<I', len(blob)))
        f.write(blob)
    manifest = {
        'format': 'flyfootball.flybody-hero', 'version': 1,
        'source': 'TuragaLab/flybody, Apache-2.0',
        'license': 'Apache-2.0',
        'bodies': [{k: b[k] for k in ('name', 'parent', 'pos', 'quat', 'joints')} for b in bodies],
        'parts': manifest_parts,
        'bbox': {'min': lo.tolist(), 'max': hi.tolist()},
        'scale': scale,
        'note': 'Real flybody meshes and body hierarchy; leg groups are animated with a tripod gait in JS. MuJoCo is not run.',
    }
    with open(OUT_JSON, 'w') as f:
        json.dump(manifest, f, indent=1)
    print('bodies', len(bodies), 'parts', len(manifest_parts), 'bytes', len(blob), 'scale', scale)

if __name__ == '__main__':
    main()
