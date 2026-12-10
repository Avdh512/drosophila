#!/usr/bin/env python3
"""Convert the flybody .msh triangle soup to binary STL and build a meshdir XML
that MuJoCo can load, then bake a short kinematic walk clip from the real
flybody joint hierarchy. Output:
  assets/flybody-stl/*.stl
  assets/flybody-fruitfly-stl.xml
  assets/flybody-walk-clip.json
"""
import json, os, struct, glob, math
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'assets', 'flybody')
OUT = os.path.join(ROOT, 'assets', 'flybody-stl')
os.makedirs(OUT, exist_ok=True)

def read_msh(path):
    b = open(path, 'rb').read()
    n = (len(b) - 12) // 36
    return np.frombuffer(b, dtype='<f4', offset=12, count=n * 9).reshape(n, 3, 3)

def write_stl(path, tris):
    with open(path, 'wb') as f:
        f.write(b'flybody'.ljust(80, b' '))
        f.write(struct.pack('<I', len(tris)))
        for tri in tris:
            # normal
            a, b, c = tri
            n = np.cross(b - a, c - a)
            l = np.linalg.norm(n)
            n = n / l if l > 0 else np.zeros(3)
            f.write(struct.pack('<3f', *n))
            for v in tri:
                f.write(struct.pack('<3f', *v))
            f.write(struct.pack('<H', 0))

for p in glob.glob(os.path.join(SRC, '*.msh')):
    tris = read_msh(p)
    write_stl(os.path.join(OUT, os.path.basename(p).replace('.msh', '.stl')), tris)

xml = open(os.path.join(ROOT, 'assets', 'flybody-fruitfly.xml')).read()
xml = xml.replace('.obj"', '.stl"')
xml = xml.replace('<compiler autolimits="true" angle="radian"/>',
                  '<compiler autolimits="true" angle="radian" meshdir="flybody-stl"/>')
# Keep only the meshes we baked; drop visual-only geoms that reference the rest.
import re
available = {os.path.basename(p).replace('.stl', '') for p in glob.glob(os.path.join(OUT, '*.stl'))}
mesh_files = {}
for line in xml.splitlines():
    m = re.search(r'<mesh name="([^"]+)" file="([^"]+)"', line)
    if m:
        mesh_files[m.group(1)] = os.path.basename(m.group(2)).replace('.stl', '')
lines = xml.splitlines()
kept = []
missing_meshes = set()
for line in lines:
    m = re.search(r'<mesh name="([^"]+)" file="([^"]+)"', line)
    if m and mesh_files.get(m.group(1)) not in available:
        missing_meshes.add(m.group(1))
        continue
    g = re.search(r'<geom[^>]*mesh="([^"]+)"', line)
    if g and mesh_files.get(g.group(1)) not in available:
        continue
    kept.append(line)
xml = '\n'.join(kept)
# Missing visual appendage meshes leave some moving bodies with only massless
# collision geoms; give those a tiny positive mass so MuJoCo accepts the model.
out_lines = []
for line in xml.splitlines():
    if '<geom' in line and 'collision' in line and 'mass=' not in line:
        line = line.replace('/>', ' mass="1e-5"/>')
    out_lines.append(line)
xml = '\n'.join(out_lines)
# Bodies whose visual meshes were not bundled (halteres, tiny mouthparts) can
# be empty; give them an explicit tiny inertial so MuJoCo accepts the model.
import xml.etree.ElementTree as ET
root_el = ET.fromstring(xml)
for body in root_el.iter('body'):
    if body.find('geom') is None and body.find('inertial') is None:
        ET.SubElement(body, 'inertial', {
            'pos': '0 0 0', 'mass': '1e-5',
            'diaginertia': '1e-9 1e-9 1e-9',
        })
xml = ET.tostring(root_el, encoding='unicode')
open(os.path.join(ROOT, 'assets', 'flybody-fruitfly-stl.xml'), 'w').write(xml)
print('stl', len(glob.glob(os.path.join(OUT, '*.stl'))), 'missing meshes dropped', len(missing_meshes))

# ---- load in MuJoCo and bake a kinematic walk clip -------------------------
import mujoco
MODEL_PATH = os.path.join(ROOT, 'assets', 'flybody-fruitfly-stl.xml')
try:
    model = mujoco.MjModel.from_xml_path(MODEL_PATH)
except Exception as e:
    print('MUJOCO LOAD FAILED:', e)
    raise SystemExit(1)
data = mujoco.MjData(model)
print('mujoco model', model.nbody, model.njnt, model.nq, model.nu)

body_names = []
for bid in range(model.nbody):
    name = mujoco.mj_id2name(model, mujoco.mjtObj.mjOBJ_BODY, bid)
    body_names.append(name or f'body_{bid}')

# leg joints and spring reference rest angles
leg_joints = []
for jid in range(model.njnt):
    name = mujoco.mj_id2name(model, mujoco.mjtObj.mjOBJ_JOINT, jid)
    if not name:
        continue
    if any(k in name for k in ('coxa', 'femur', 'tibia', 'tarsus', 'claw')):
        adr = model.jnt_qposadr[jid]
        qspring = float(model.qpos_spring[adr]) if model.qpos_spring is not None else 0.0
        leg_joints.append((name, adr, qspring))
print('leg joints', len(leg_joints))

# group by leg side/segment for phases
def phase_of(name):
    if 'T2' in name:
        return math.pi if 'left' in name else 0.0
    return 0.0 if 'left' in name else math.pi

def amp_of(name):
    if 'coxa' in name: return 0.12
    if 'femur' in name: return 0.22
    if 'tibia' in name: return 0.30
    if 'tarsus' in name: return 0.12
    return 0.06

frames = 60
clip = []
for f in range(frames):
    t = f / frames * math.pi * 2
    for name, adr, qspring in leg_joints:
        data.qpos[adr] = qspring + math.sin(t + phase_of(name)) * amp_of(name)
    mujoco.mj_forward(model, data)
    poses = []
    for bid in range(model.nbody):
        p = data.xpos[bid]
        q = data.xquat[bid]
        poses.extend([round(float(p[0]), 6), round(float(p[1]), 6), round(float(p[2]), 6),
                      round(float(q[0]), 6), round(float(q[1]), 6), round(float(q[2]), 6), round(float(q[3]), 6)])
    clip.append(poses)

meta = {
    'format': 'flyfootball.flybody-clip', 'version': 1,
    'source': 'TuragaLab/flybody, Apache-2.0',
    'bodies': body_names, 'posesPerBody': 7, 'frames': clip,
    'note': 'Kinematic walk clip baked from the real flybody MJCF in MuJoCo; qpos springs + sinusoidal leg joints. Used by the browser hero rig.',
}
with open(os.path.join(ROOT, 'assets', 'flybody-walk-clip.json'), 'w') as f:
    json.dump(meta, f)
print('clip', len(clip), 'x', len(body_names), 'poses')
