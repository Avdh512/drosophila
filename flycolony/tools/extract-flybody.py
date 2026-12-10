#!/usr/bin/env python3
"""Extract a JS-portable locomotion model from TuragaLab/flybody's MuJoCo XML.

flybody is Apache-2.0 (see vendor/flybody/LICENSE). We do NOT ship its Python
solver; this script reads the vendored `fruitfly.xml` and the wing membrane OBJ,
then writes the morphology, leg lengths, wing geometry, gait and wingbeat
constants that flycolony's JavaScript movement layer uses.

    python tools/extract-flybody.py

Outputs:
    data/flybody-model.json
    sim/flybody-model.js
"""
import json
import math
import os
import re
import xml.etree.ElementTree as ET
from datetime import datetime

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
XML = os.path.join(ROOT, 'vendor', 'flybody', 'fruitfly.xml')
WING = os.path.join(ROOT, 'vendor', 'flybody', 'wing_left_membrane.obj')
OUT_JSON = os.path.join(ROOT, 'data', 'flybody-model.json')
OUT_JS = os.path.join(ROOT, 'sim', 'flybody-model.js')


def vec(text):
    return [float(x) for x in text.split()] if text else [0.0, 0.0, 0.0]


def norm(v):
    return math.sqrt(sum(x * x for x in v))


def body_map(root):
    out = {}

    def walk(el):
        if el.tag == 'body':
            out[el.get('name')] = el
        for c in el:
            walk(c)

    walk(root.find('worldbody'))
    return out


def leg_lengths(bodies, leg, side):
    names = [f'coxa_{leg}_{side}', f'femur_{leg}_{side}', f'tibia_{leg}_{side}',
             f'tarsus_{leg}_{side}', f'tarsus2_{leg}_{side}', f'tarsus3_{leg}_{side}',
             f'tarsus4_{leg}_{side}']
    lengths = []
    for n in names:
        b = bodies.get(n)
        if b is None:
            continue
        lengths.append(norm(vec(b.get('pos'))))
    return {
        'segments': {n: round(norm(vec(bodies[n].get('pos'))), 5) for n in names if n in bodies},
        'total': round(sum(lengths), 5),
    }


def wing_geometry(path):
    verts = []
    faces = []
    with open(path, encoding='utf-8', errors='ignore') as fh:
        for line in fh:
            if line.startswith('v '):
                verts.append(tuple(float(x) for x in line.split()[1:4]))
            elif line.startswith('f '):
                idx = [int(p.split('/')[0]) - 1 for p in line.split()[1:]]
                for i in range(1, len(idx) - 1):
                    faces.append((idx[0], idx[i], idx[i + 1]))
    xs = [v[0] for v in verts]
    ys = [v[1] for v in verts]
    zs = [v[2] for v in verts]
    area = 0.0
    for a, b, c in faces:
        ax, ay, az = verts[b][0] - verts[a][0], verts[b][1] - verts[a][1], verts[b][2] - verts[a][2]
        bx, by, bz = verts[c][0] - verts[a][0], verts[c][1] - verts[a][1], verts[c][2] - verts[a][2]
        cx, cy, cz = ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx
        area += 0.5 * math.sqrt(cx * cx + cy * cy + cz * cz)
    # MuJoCo's <mesh scale="0.1 0.1 0.1"> applies to every mesh in this model
    return {
        'span': round((max(ys) - min(ys)) * 0.1, 5),
        'chord': round((max(xs) - min(xs)) * 0.1, 5),
        'thickness': round((max(zs) - min(zs)) * 0.1, 5),
        'area': round(area * 0.01, 6),
        'vertices': len(verts),
        'triangles': len(faces),
        'meshScale': 0.1,
    }


def main():
    tree = ET.parse(XML)
    root = tree.getroot()
    option = root.find('option')
    bodies = body_map(root)

    # body length: head offset + abdomen chain
    head = norm(vec(bodies['head'].get('pos')))
    abd = bodies['abdomen']
    abd_len = norm(vec(abd.get('pos')))
    node = abd
    for i in range(2, 8):
        nxt = node.find(f"body[@name='abdomen_{i}']")
        if nxt is None:
            break
        abd_len += norm(vec(nxt.get('pos')))
        node = nxt
    body_length = head + abd_len

    legs = {}
    for leg in ['T1', 'T2', 'T3']:
        for side in ['left', 'right']:
            legs[f'{leg}_{side}'] = leg_lengths(bodies, leg, side)
    avg_leg = sum(v['total'] for v in legs.values()) / len(legs)

    wing = wing_geometry(WING)
    # Real constants read from flybody/tasks/constants.py (fetched 2026-12-10)
    wing.update({
        'baseFreqHz': 218.0,
        'relFreqRange': 0.05,
        'numFreqs': 201,
        'damping': 0.007769230,
        'stiffness': 0.01,
        'fluidCoef': [1.0, 0.5, 1.5, 1.7, 1.0],
        'flightBodyPitchDeg': 47.5,
        'terminalHeightCm': 0.2,
    })

    # thorax mass is the only explicit body mass in the XML
    thorax_mass = 0.00034
    model = {
        'source': {
            'repo': 'https://github.com/TuragaLab/flybody',
            'license': 'Apache-2.0',
            'xml': 'flybody/fruitfly/assets/fruitfly.xml',
            'wing': 'flybody/fruitfly/assets/wing_left_membrane.obj',
            'constants': 'flybody/tasks/constants.py',
            'extracted': datetime.utcnow().isoformat() + 'Z',
            'note': 'MuJoCo solver is not used at runtime; these are the morphology/control constants flycolony ports to JS.',
        },
        'units': {
            'model': 'model units after mesh scale 0.1',
            'gravity': vec(option.get('gravity')),
            'airDensity': float(option.get('density')),
            'viscosity': float(option.get('viscosity')),
            'timestep': float(option.get('timestep')),
        },
        'body': {
            'bodyLength': round(body_length, 5),
            'headOffset': round(head, 5),
            'abdomenLength': round(abd_len, 5),
            'thoraxMassKg': thorax_mass,
            'massNote': 'XML only states thorax mass; mesh bodies get density-derived mass in MuJoCo.',
        },
        'legs': {
            'averageLength': round(avg_leg, 5),
            'legLengthOverBody': round(avg_leg / body_length, 4),
            'detail': legs,
            'jointRanges': {
                'coxa_abduct_T1_left': [-0.79, 0.79],
                'femur_T1_left': [-1.0, 1.6],
                'tibia_T1_left': [-2.2, 0.0],
                'note': 'representative ranges; full per-joint ranges are in the vendored XML',
            },
        },
        'wing': wing,
        'gait': {
            'pattern': 'tripod',
            'groups': [
                ['T1_left', 'T2_right', 'T3_left'],
                ['T1_right', 'T2_left', 'T3_right'],
            ],
            'strideAngleRad': 0.9,
            'strideHz': 3.0,
            'adhesion': 'tarsal adhesion pads (flygym/NeuroMechFly concept, flybody adhesion geoms)',
        },
        'control': {
            'walkControlHz': 500,
            'flyControlHz': 5000,
            'walkTerminalLinSpeedCmS': 50,
            'walkTerminalAngSpeedRadS': 200,
            'wingbeatHz': 218,
        },
    }

    os.makedirs(os.path.dirname(OUT_JSON), exist_ok=True)
    with open(OUT_JSON, 'w', encoding='utf-8') as fh:
        json.dump(model, fh, indent=2)
    js = '// GENERATED by tools/extract-flybody.py from TuragaLab/flybody (Apache-2.0).\n'
    js += '// Do not edit by hand; run the extractor again to refresh.\n'
    js += 'export const FLYBODY_MODEL = ' + json.dumps(model, indent=2) + ';\n'
    with open(OUT_JS, 'w', encoding='utf-8') as fh:
        fh.write(js)
    print(f'wrote {OUT_JSON} and {OUT_JS}')
    print(f"bodyLength={model['body']['bodyLength']} avgLeg={model['legs']['averageLength']} "
          f"leg/body={model['legs']['legLengthOverBody']} wingArea={wing['area']} wingSpan={wing['span']}")


if __name__ == '__main__':
    main()
