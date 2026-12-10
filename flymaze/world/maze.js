// flymaze/world/maze.js — deterministic multi-floor maze generator.
// Pure data: no three.js. Produces walls, floor/ceiling slabs (with real holes),
// shafts, atriums, low tunnels, vents, narrow slits, drops, props, hazards,
// switches/doors, collision AABBs, a spatial hash and a BFS smell/progress field.
//
// Coordinates: +Y up. Cell centres at ((x+0.5)*cell, level*levelHeight, (z+0.5)*cell).
// Floors sit at y = level*levelHeight (top surface).

import { mulberry32, hashSeed, shuffle, pick } from '../../flycore/rng.js';
import { SpatialHash, box, clamp, wrapPi } from '../../flycore/math.js';

const V = (l, x, z, W, H) => (l * W + x) * H + z;

export function generateMaze(cfg) {
  const W = cfg.maze.width;
  const H = cfg.maze.depth;
  const L = cfg.maze.levels;
  const CS = cfg.maze.cell;
  const LH = cfg.maze.levelHeight;
  const WH = cfg.maze.wallHeight;
  const WT = cfg.maze.wallThickness;
  const FT = cfg.maze.floorThickness;
  const seed = cfg.seed >>> 0 || 1;

  const rng = mulberry32(hashSeed(`${seed}:maze`));
  const rngProps = mulberry32(hashSeed(`${seed}:props`));
  const rngHaz = mulberry32(hashSeed(`${seed}:hazards`));
  const rngGap = mulberry32(hashSeed(`${seed}:gaps`));
  const floorYOf = (l) => l * LH;

  // ------------------------------------------------------------- walls -----
  const wallW = new Uint8Array(L * W * H).fill(1); // west boundary of (x,z)
  const wallN = new Uint8Array(L * W * H).fill(1); // north boundary of (x,z)

  for (let l = 0; l < L; l++) {
    const visited = new Uint8Array(W * H);
    const stack = [[(rng() * W) | 0, (rng() * H) | 0]];
    visited[stack[0][0] * H + stack[0][1]] = 1;
    while (stack.length) {
      const [x, z] = stack[stack.length - 1];
      const nbrs = [];
      if (x > 0 && !visited[(x - 1) * H + z]) nbrs.push([x - 1, z, 'W']);
      if (x < W - 1 && !visited[(x + 1) * H + z]) nbrs.push([x + 1, z, 'E']);
      if (z > 0 && !visited[x * H + z - 1]) nbrs.push([x, z - 1, 'N']);
      if (z < H - 1 && !visited[x * H + z + 1]) nbrs.push([x, z + 1, 'S']);
      if (!nbrs.length) {
        stack.pop();
        continue;
      }
      const [nx, nz, dir] = pick(rng, nbrs);
      if (dir === 'W') wallW[V(l, x, z, W, H)] = 0;
      if (dir === 'E') wallW[V(l, x + 1, z, W, H)] = 0;
      if (dir === 'N') wallN[V(l, x, z, W, H)] = 0;
      if (dir === 'S') wallN[V(l, x, z + 1, W, H)] = 0;
      visited[nx * H + nz] = 1;
      stack.push([nx, nz]);
    }
  }

  // braiding: remove some walls to create loops (lower difficulty)
  const braid = cfg.maze.braid;
  if (braid > 0) {
    for (let l = 0; l < L; l++) {
      for (let x = 1; x < W; x++) {
        for (let z = 0; z < H; z++) {
          if (wallW[V(l, x, z, W, H)] && rngProps() < braid) wallW[V(l, x, z, W, H)] = 0;
        }
      }
      for (let x = 0; x < W; x++) {
        for (let z = 1; z < H; z++) {
          if (wallN[V(l, x, z, W, H)] && rngProps() < braid) wallN[V(l, x, z, W, H)] = 0;
        }
      }
    }
  }

  // ---------------------------------------------------------- start/exit ----
  const cur = cfg.curated || {};
  const startCell = cur.start
    ? [cur.start[0], cur.start[1], cur.start[2]]
    : [1, 1, 0];
  const exitCell = cur.exit
    ? [cur.exit[0], cur.exit[1], cur.exit[2]]
    : [W - 2, H - 2, L - 1];
  startCell[0] = clamp(startCell[0] | 0, 0, W - 1);
  startCell[1] = clamp(startCell[1] | 0, 0, H - 1);
  startCell[2] = clamp(startCell[2] | 0, 0, L - 1);
  exitCell[0] = clamp(exitCell[0] | 0, 0, W - 1);
  exitCell[1] = clamp(exitCell[1] | 0, 0, H - 1);
  exitCell[2] = clamp(exitCell[2] | 0, 0, L - 1);
  if (exitCell[2] === startCell[2]) {
    exitCell[2] = exitCell[2] === 0 ? L - 1 : 0;
  }
  if (exitCell[0] === startCell[0] && exitCell[1] === startCell[1]) {
    exitCell[0] = exitCell[0] > 0 ? 0 : W - 1;
  }

  // Four entrances, one from each side of the bottom floor. The curated start
  // stays first; the others are real spawn zones so the colony does not all
  // pour out of one corner.
  const startCandidates = [
    [startCell[0], startCell[1], startCell[2]],
    [1, 1, 0],
    [W - 2, 1, 0],
    [1, H - 2, 0],
    [W - 2, H - 2, 0],
  ];
  const startCells = [];
  const startKeys = new Set();
  for (const c of startCandidates) {
    const x = clamp(c[0] | 0, 0, W - 1);
    const z = clamp(c[1] | 0, 0, H - 1);
    const l = clamp(c[2] | 0, 0, L - 1);
    const key = `${l},${x},${z}`;
    if (startKeys.has(key)) continue;
    if (x === exitCell[0] && z === exitCell[1] && l === exitCell[2]) continue;
    startKeys.add(key);
    startCells.push([x, z, l]);
    if (startCells.length >= 4) break;
  }
  const isStartCell = (l, x, z) => {
    const k = `${l},${x},${z}`;
    return startKeys.has(k);
  };
  const hubCell = [Math.floor(W / 2), Math.floor(H / 2), startCell[2]];
  if (hubCell[0] === startCell[0] && hubCell[1] === startCell[1]) hubCell[0] = Math.min(W - 2, hubCell[0] + 2);
  const hubKey = `${hubCell[2]},${hubCell[0]},${hubCell[1]}`;
  const isHubCell = (l, x, z) => `${l},${x},${z}` === hubKey;

  // ------------------------------------------------------------- holes -----
  // floorHole[l] means the floor of level l is open (a hole to level l-1)
  // ceilHole[l]  means the ceiling of level l is open (a hole to level l+1)
  const floorHole = Array.from({ length: L }, () => new Uint8Array(W * H));
  const ceilHole = Array.from({ length: L }, () => new Uint8Array(W * H));

  const shafts = [];
  const usedShaftCells = new Set();

  function validShaftCell(x, z, l, span = 1) {
    if (x < 0 || z < 0 || x >= W || z >= H) return false;
    if (usedShaftCells.has(`${x},${z}`)) return false;
    if (isStartCell(l, x, z)) return false;
    if (isStartCell(l + 1, x, z)) return false;
    if (isHubCell(l, x, z)) return false;
    if (x === exitCell[0] && z === exitCell[1] && l === exitCell[2]) return false;
    for (let s = 0; s <= span; s++) {
      if (l + s >= L) return false;
      const key = `${x},${z},${l + s}`;
      if (usedShaftCells.has(key)) return false;
    }
    return true;
  }

  function addShaft(x, z, from, to, radius, kind) {
    const span = to - from;
    if (span < 1) return;
    if (!validShaftCell(x, z, from, span)) return;
    usedShaftCells.add(`${x},${z}`);
    for (let l = from; l <= to; l++) usedShaftCells.add(`${x},${z},${l}`);
    for (let l = from + 1; l <= to; l++) floorHole[l][x * H + z] = 1;
    for (let l = from; l < to; l++) ceilHole[l][x * H + z] = 1;
    const s = { x, z, from, to, radius, kind, id: shafts.length };
    shafts.push(s);
    return s;
  }

  // curated shafts first
  if (Array.isArray(cur.forcedShafts)) {
    for (const f of cur.forcedShafts) {
      const [x, z, l] = f;
      if (l + 1 < L) addShaft(x, z, l, l + 1, CS * 0.5, 'wide');
    }
  }

  // one guaranteed wide shaft a few cells from the start and exit
  const shaftTargets = [
    [clamp(startCell[0] + 2, 1, W - 2), clamp(startCell[1] + 2, 1, H - 2), 0],
    [clamp(exitCell[0] - 2, 1, W - 2), clamp(exitCell[1] - 2, 1, H - 2), Math.max(0, L - 2)],
  ];
  for (const [x, z, l] of shaftTargets) {
    if (l + 1 < L) addShaft(x, z, l, l + 1, CS * 0.5, 'wide');
  }

  const shaftCells = [];
  for (let l = 0; l < L - 1; l++) {
    for (let x = 1; x < W - 1; x++) {
      for (let z = 1; z < H - 1; z++) shaftCells.push([x, z, l]);
    }
  }
  shuffle(rngHaz, shaftCells);

  const wantShafts = cfg.maze.shaftCount * (L - 1);
  let made = 0;
  for (const [x, z, l] of shaftCells) {
    if (made >= wantShafts) break;
    if (usedShaftCells.has(`${x},${z}`)) continue;
    let radius = CS * 0.5;
    let kind = 'wide';
    const r = rngHaz();
    if (r < 0.08) {
      radius = 0.34; // narrow: only a fly passes
      kind = 'narrow';
    } else if (r < 0.16) {
      radius = 0.27;
      kind = 'vent';
    } else if (r < 0.26) {
      radius = 0.4;
      kind = 'drop';
    }
    if (addShaft(x, z, l, l + 1, radius, kind)) made++;
  }

  // atriums: multi-storey open chambers
  for (let a = 0; a < cfg.maze.atriumCount; a++) {
    const x = 2 + ((rngHaz() * (W - 4)) | 0);
    const z = 2 + ((rngHaz() * (H - 4)) | 0);
    const from = (rngHaz() * Math.max(1, L - 2)) | 0;
    const to = Math.min(L - 1, from + 2);
    if (to - from >= 2) addShaft(x, z, from, to, CS * 0.5, 'atrium');
  }

  // vents: narrow ceiling shafts with a grille on the lower ceiling
  const ventSeeds = [];
  const ventCandidates = [];
  for (let l = 0; l < L - 1; l++) {
    for (let x = 1; x < W - 1; x++) {
      for (let z = 1; z < H - 1; z++) ventCandidates.push([x, z, l]);
    }
  }
  shuffle(rngHaz, ventCandidates);
  for (const [x, z, l] of ventCandidates) {
    if (ventSeeds.length >= cfg.maze.ventCount) break;
    if (usedShaftCells.has(`${x},${z}`)) continue;
    const s = addShaft(x, z, l, l + 1, 0.3, 'vent');
    if (s) ventSeeds.push({ x, z, level: l, shaft: s.id });
  }

  // Guarantee at least one vertical opening in every floor gap. Each floor's
  // maze is connected, so this is enough to make the whole tower reachable.
  for (let l = 0; l < L - 1; l++) {
    if (shafts.some((s) => s.from <= l && s.to > l)) continue;
    let added = false;
    for (let tries = 0; tries < 300 && !added; tries++) {
      const x = 1 + ((rngHaz() * (W - 2)) | 0);
      const z = 1 + ((rngHaz() * (H - 2)) | 0);
      if (isStartCell(l, x, z) || isStartCell(l + 1, x, z)) continue;
      if (x === exitCell[0] && z === exitCell[1]) continue;
      if (addShaft(x, z, l, l + 1, CS * 0.5, 'wide')) added = true;
    }
  }

  const floors = []; // {b, kind, level, x, z}
  const ceilings = [];
  const walls = [];
  const props = [];
  const tunnels = [];
  const vents = [];
  const drops = [];
  const gaps = [];
  const colliders = [];

  const addFloorTile = (l, x, z, hole = 0) => {
    const x0 = x * CS;
    const z0 = z * CS;
    const y = l * LH;
    if (hole <= 0.01) {
      const b = [x0, y - FT, z0, x0 + CS, y, z0 + CS];
      floors.push({ b, level: l, kind: 'floor' });
      colliders.push({ b, payload: { kind: 'floor', level: l } });
      return;
    }
    const cx = x0 + CS / 2;
    const cz = z0 + CS / 2;
    const r = clamp(hole, 0.2, CS / 2 - 0.02);
    const strips = [
      [x0, y - FT, z0, cx - r, y, z0 + CS], // west
      [cx + r, y - FT, z0, x0 + CS, y, z0 + CS], // east
      [cx - r, y - FT, z0, cx + r, y, cz - r], // north
      [cx - r, y - FT, cz + r, cx + r, y, z0 + CS], // south
    ];
    for (const b of strips) {
      floorHole[l][x * H + z] = 1;
      floors.push({ b, level: l, kind: 'floor-edge' });
      colliders.push({ b, payload: { kind: 'floor', level: l } });
    }
  };

  const addCeilTile = (l, x, z, hole = 0) => {
    const x0 = x * CS;
    const z0 = z * CS;
    const y = l * LH + WH;
    if (hole <= 0.01) {
      const b = [x0, y, z0, x0 + CS, y + FT, z0 + CS];
      ceilings.push({ b, level: l, kind: 'ceiling' });
      colliders.push({ b, payload: { kind: 'ceiling', level: l } });
      return;
    }
    const cx = x0 + CS / 2;
    const cz = z0 + CS / 2;
    const r = clamp(hole, 0.2, CS / 2 - 0.02);
    const strips = [
      [x0, y, z0, cx - r, y + FT, z0 + CS],
      [cx + r, y, z0, x0 + CS, y + FT, z0 + CS],
      [cx - r, y, z0, cx + r, y + FT, cz - r],
      [cx - r, y, cz + r, cx + r, y + FT, z0 + CS],
    ];
    for (const b of strips) {
      ceilHole[l][x * H + z] = 1;
      ceilings.push({ b, level: l, kind: 'ceiling-edge' });
      colliders.push({ b, payload: { kind: 'ceiling', level: l } });
    }
  };

  // shaft hole radius per cell (for tiles)
  const holeRadius = new Map();
  for (const s of shafts) {
    for (let l = s.from + 1; l <= s.to; l++) holeRadius.set(`${l},${s.x},${s.z}`, s.radius);
    for (let l = s.from; l < s.to; l++) holeRadius.set(`${l},${s.x},${s.z}`, s.radius);
  }

  for (let l = 0; l < L; l++) {
    for (let x = 0; x < W; x++) {
      for (let z = 0; z < H; z++) {
        const key = `${l},${x},${z}`;
        const r = holeRadius.get(key) || 0;
        // floor of level l exists unless a shaft from below pierces it
        if (floorHole[l][x * H + z]) addFloorTile(l, x, z, r);
        else addFloorTile(l, x, z, 0);
        // ceiling of level l
        if (ceilHole[l][x * H + z]) addCeilTile(l, x, z, r);
        else addCeilTile(l, x, z, 0);
      }
    }
  }

  // ------------------------------------------------------------- walls -----
  // Outer shell.
  for (let l = 0; l < L; l++) {
    const y = l * LH;
    const yc = y + WH / 2;
    const shell = [
      box((W * CS) / 2, yc, -WT / 2, W * CS + WT * 2, WH, WT),
      box((W * CS) / 2, yc, H * CS + WT / 2, W * CS + WT * 2, WH, WT),
      box(-WT / 2, yc, (H * CS) / 2, WT, WH, H * CS),
      box(W * CS + WT / 2, yc, (H * CS) / 2, WT, WH, H * CS),
    ];
    for (const b of shell) {
      walls.push({ b, level: l, kind: 'outer' });
      colliders.push({ b, payload: { kind: 'wall', level: l } });
    }
  }

  // interior walls
  for (let l = 0; l < L; l++) {
    const yc = l * LH + WH / 2;
    for (let x = 1; x < W; x++) {
      for (let z = 0; z < H; z++) {
        if (!wallW[V(l, x, z, W, H)]) continue;
        const b = box(x * CS, yc, (z + 0.5) * CS, WT, WH, CS);
        walls.push({ b, level: l, kind: 'wall' });
        colliders.push({ b, payload: { kind: 'wall', level: l } });
      }
    }
    for (let x = 0; x < W; x++) {
      for (let z = 1; z < H; z++) {
        if (!wallN[V(l, x, z, W, H)]) continue;
        const b = box((x + 0.5) * CS, yc, z * CS, CS, WH, WT);
        walls.push({ b, level: l, kind: 'wall' });
        colliders.push({ b, payload: { kind: 'wall', level: l } });
      }
    }
  }

  // -------------------------------------------------------- narrow gaps ----
  // Turn some closed interior walls into a wall with a 0.55 m vertical slit.
  const gapCandidates = [];
  for (let l = 0; l < L; l++) {
    for (let x = 1; x < W; x++) {
      for (let z = 0; z < H; z++) {
        if (wallW[V(l, x, z, W, H)]) gapCandidates.push({ l, x, z, axis: 'W' });
      }
    }
    for (let x = 0; x < W; x++) {
      for (let z = 1; z < H; z++) {
        if (wallN[V(l, x, z, W, H)]) gapCandidates.push({ l, x, z, axis: 'N' });
      }
    }
  }
  shuffle(rngGap, gapCandidates);
  const gapTargets = Math.min(cfg.maze.gapCount, Math.floor(gapCandidates.length / 4));
  for (let i = 0; i < gapTargets; i++) {
    const c = gapCandidates[i];
    const yc = c.l * LH + WH / 2;
    const slit = 0.55;
    const solid = (CS - slit) / 2;
    const offset = (CS + slit) / 4;
    let b1;
    let b2;
    if (c.axis === 'W') {
      const x = c.x * CS;
      const z = (c.z + 0.5) * CS;
      b1 = box(x, yc, z - offset, WT, WH, solid);
      b2 = box(x, yc, z + offset, WT, WH, solid);
    } else {
      const x = (c.x + 0.5) * CS;
      const z = c.z * CS;
      b1 = box(x - offset, yc, z, solid, WH, WT);
      b2 = box(x + offset, yc, z, solid, WH, WT);
    }
    // remove the original full wall collider/visual (match its exact centre)
    const cx = c.axis === 'W' ? c.x * CS : (c.x + 0.5) * CS;
    const cz = c.axis === 'W' ? (c.z + 0.5) * CS : c.z * CS;
    for (const arr of [walls, colliders]) {
      for (let k = arr.length - 1; k >= 0; k--) {
        const bb = arr[k].b;
        const centerX = (bb[0] + bb[3]) / 2;
        const centerY = (bb[1] + bb[4]) / 2;
        const centerZ = (bb[2] + bb[5]) / 2;
        if (
          Math.abs(centerX - cx) < 0.05 &&
          Math.abs(centerY - yc) < 0.05 &&
          Math.abs(centerZ - cz) < 0.05
        ) {
          arr.splice(k, 1);
        }
      }
    }
    // the slit is a real passage for smell/progress
    if (c.axis === 'W') wallW[V(c.l, c.x, c.z, W, H)] = 0;
    else wallN[V(c.l, c.x, c.z, W, H)] = 0;
    for (const b of [b1, b2]) {
      walls.push({ b, level: c.l, kind: 'gap' });
      colliders.push({ b, payload: { kind: 'wall', level: c.l } });
    }
    gaps.push({ level: c.l, x: c.x, z: c.z, axis: c.axis, slit });
  }

  // ------------------------------------------------------- low tunnels -----
  const openCells = [];
  for (let l = 0; l < L; l++) {
    for (let x = 1; x < W - 1; x++) {
      for (let z = 1; z < H - 1; z++) {
        const key = `${l},${x},${z}`;
        if (holeRadius.has(key)) continue;
        if (isStartCell(l, x, z)) continue;
        if (isHubCell(l, x, z)) continue;
        if (l === exitCell[2] && x === exitCell[0] && z === exitCell[1]) continue;
        openCells.push([x, z, l]);
      }
    }
  }
  shuffle(rngHaz, openCells);
  const usedTunnel = new Set();
  let tCount = 0;
  for (const [x, z, l] of openCells) {
    if (tCount >= cfg.maze.tunnelCount) break;
    if (usedTunnel.has(`${x},${z},${l}`)) continue;
    const b = box((x + 0.5) * CS, l * LH + 0.96, (z + 0.5) * CS, CS, 0.12, CS);
    tunnels.push({ b, x, z, level: l });
    colliders.push({ b, payload: { kind: 'tunnel', level: l } });
    usedTunnel.add(`${x},${z},${l}`);
    tCount++;
  }

  // ---------------------------------------------------------- vents --------
  for (const v of ventSeeds) {
    const { x, z, level: l } = v;
    const y = l * LH + WH;
    const cx = (x + 0.5) * CS;
    const cz = (z + 0.5) * CS;
    // three bars across the ceiling hole: a fly can pass between them
    for (let k = -1; k <= 1; k++) {
      const b = box(cx, y + 0.03, cz + k * 0.62, CS, 0.06, 0.1);
      colliders.push({ b, payload: { kind: 'vent-bar', level: l } });
    }
    vents.push({ x, z, level: l, pos: [cx, y + 0.1, cz] });
  }

  // --------------------------------------------------------- one-way drops --
  for (const s of shafts) {
    if (s.kind !== 'drop') continue;
    const cx = (s.x + 0.5) * CS;
    const cz = (s.z + 0.5) * CS;
    drops.push({
      shaft: s.id,
      pos: [cx, s.from * LH + 0.4, cz],
      force: { x: 0, y: -7.5, z: 0 },
      radius: CS * 0.6,
    });
  }

  // ------------------------------------------------------------- props -----
  const propCells = openCells.filter(([x, z, l]) => {
    if (l === startCell[2] && x === startCell[0] && z === startCell[1]) return false;
    if (l === exitCell[2] && x === exitCell[0] && z === exitCell[1]) return false;
    return true;
  });
  shuffle(rngProps, propCells);
  const propCount = Math.min(
    Math.floor((W * H * L) * cfg.maze.propDensity),
    Math.floor(propCells.length * 0.55),
  );
  const propTypes = ['crate', 'barrel', 'shelf', 'pipe', 'lamp', 'crate'];
  for (let i = 0; i < propCount; i++) {
    const [x, z, l] = propCells[i];
    const type = propTypes[(rngProps() * propTypes.length) | 0];
    const cx = (x + 0.5) * CS;
    const cz = (z + 0.5) * CS;
    const floorY = l * LH;
    let size;
    let pos;
    let solid = true;
    let color = null;
    if (type === 'crate') {
      size = [0.8 + rngProps() * 0.25, 0.65 + rngProps() * 0.3, 0.8 + rngProps() * 0.25];
      pos = [cx + (rngProps() - 0.5) * 0.9, floorY + size[1] / 2, cz + (rngProps() - 0.5) * 0.9];
      color = '#7b5a3a';
    } else if (type === 'barrel') {
      size = [0.65, 0.85, 0.65];
      pos = [cx + (rngProps() - 0.5) * 1.0, floorY + size[1] / 2, cz + (rngProps() - 0.5) * 1.0];
      color = '#5c6b52';
    } else if (type === 'shelf') {
      size = [0.45, 1.5, 1.6];
      const side = rngProps() < 0.5 ? -1 : 1;
      pos = [cx + side * 0.85, floorY + size[1] / 2, cz];
      color = '#6b4f36';
    } else if (type === 'pipe') {
      size = [0.24, 0.24, 1.6];
      pos = [cx, floorY + 0.4 + rngProps() * 1.5, cz];
      solid = false; // decorative pipes near the ceiling
      color = '#6a7b72';
    } else {
      size = [0.42, 0.4, 0.42];
      pos = [cx, floorY + WH - 0.25, cz];
      solid = false;
      color = '#ffd28a';
    }
    const p = { type, pos, size, color, level: l };
    props.push(p);
    if (solid) {
      const b = box(pos[0], pos[1], pos[2], size[0], size[1], size[2]);
      p.b = b;
      colliders.push({ b, payload: { kind: 'prop', level: l } });
    }
  }

  // ----------------------------------------------------------- hazards -----
  const hazards = [];
  const hazardCells = openCells.slice();
  shuffle(rngHaz, hazardCells);
  let hi = 0;
  const nextCell = () => hazardCells[hi++ % hazardCells.length];

  const makeHazardAt = (type, x, z, l) => {
    const cx = (x + 0.5) * CS;
    const cz = (z + 0.5) * CS;
    const floorY = l * LH;
    return { type, level: l, cell: [x, z], pos: [cx, floorY + 1.0, cz], floorY };
  };

  for (let i = 0; i < cfg.hazards.fan.count; i++) {
    const [x, z, l] = nextCell();
    const h = makeHazardAt('fan', x, z, l);
    h.center = [h.pos[0], floorYOf(l) + WH - 0.45, h.pos[2]];
    h.radius = cfg.hazards.fan.radius;
    h.speed = cfg.hazards.fan.speed;
    h.force = cfg.hazards.fan.force;
    hazards.push(h);
    // fan hub is solid
    const b = box(h.center[0], h.center[1], h.center[2], 0.3, 0.3, 0.3);
    colliders.push({ b, payload: { kind: 'fan-hub' } });
  }

  for (let i = 0; i < cfg.hazards.paper.count; i++) {
    const [x, z, l] = nextCell();
    const h = makeHazardAt('paper', x, z, l);
    const side = rngHaz() < 0.5;
    h.size = side ? [0.06, 1.5, 1.4] : [1.4, 1.5, 0.06];
    h.pos = [
      (x + (side ? 0.5 : 0.5)) * CS + (side ? (rngHaz() < 0.5 ? -0.9 : 0.9) : 0),
      floorYOf(l) + 1.2,
      (z + 0.5) * CS + (side ? 0 : rngHaz() < 0.5 ? -0.9 : 0.9),
    ];
    h.drag = cfg.hazards.paper.drag;
    h.hold = cfg.hazards.paper.hold;
    hazards.push(h);
  }

  for (let i = 0; i < cfg.hazards.web.count; i++) {
    const [x, z, l] = nextCell();
    const h = makeHazardAt('web', x, z, l);
    h.pos[1] = floorYOf(l) + 0.9;
    h.radius = cfg.hazards.web.radius;
    h.drag = cfg.hazards.web.drag;
    h.hold = cfg.hazards.web.hold;
    hazards.push(h);
  }

  for (let i = 0; i < cfg.hazards.hand.count; i++) {
    const [x, z, l] = nextCell();
    const h = makeHazardAt('hand', x, z, l);
    h.pos[1] = floorYOf(l) + WH - 1.1;
    h.period = cfg.hazards.hand.period;
    h.telegraph = cfg.hazards.hand.telegraph;
    h.down = cfg.hazards.hand.down;
    h.radius = cfg.hazards.hand.radius;
    h.phase = rngHaz() * h.period;
    h.hit = false;
    hazards.push(h);
  }

  for (let i = 0; i < cfg.hazards.wind.count; i++) {
    const [x, z, l] = nextCell();
    const h = makeHazardAt('wind', x, z, l);
    h.dir = [rngHaz() < 0.5 ? -1 : 1, 0, (rngHaz() - 0.5) * 0.6];
    h.force = cfg.hazards.wind.force;
    h.radius = cfg.hazards.wind.radius;
    hazards.push(h);
  }

  // --------------------------------------------------- doors and switches ---
  const doors = [];
  const switches = [];
  const doorCells = new Set();

  function pickDoorBoundary() {
    // choose a currently closed interior wall whose removal makes a long loop
    for (let tries = 0; tries < 400; tries++) {
      const l = (rngHaz() * L) | 0;
      const x = 1 + ((rngHaz() * (W - 1)) | 0);
      const z = (rngHaz() * H) | 0;
      if (!wallW[V(l, x, z, W, H)]) continue;
      if (doorCells.has(`${l},${x},${z},W`)) continue;
      return { l, x, z, axis: 'W' };
    }
    return null;
  }

  function openBoundaryToDoor(c, doorId) {
    // open the wall (shortcut) and put a closed door in the gap
    if (c.axis === 'W') {
      wallW[V(c.l, c.x, c.z, W, H)] = 0;
      const b = box(c.x * CS, c.l * LH + WH / 2, (c.z + 0.5) * CS, WT * 1.8, WH, CS * 0.94);
      const payload = { kind: 'door', doorId, enabled: true };
      const entry = { b, payload };
      colliders.push(entry);
      doors.push({
        id: doorId,
        b,
        entry,
        pos: [(c.x) * CS, c.l * LH + WH / 2, (c.z + 0.5) * CS],
        axis: 'W',
        level: c.l,
        open: false,
        mode: 'switch',
      });
    } else {
      wallN[V(c.l, c.x, c.z, W, H)] = 0;
      const b = box((c.x + 0.5) * CS, c.l * LH + WH / 2, c.z * CS, CS * 0.94, WH, WT * 1.8);
      const payload = { kind: 'door', doorId, enabled: true };
      const entry = { b, payload };
      colliders.push(entry);
      doors.push({
        id: doorId,
        b,
        entry,
        pos: [(c.x + 0.5) * CS, c.l * LH + WH / 2, c.z * CS],
        axis: 'N',
        level: c.l,
        open: false,
        mode: 'switch',
      });
    }
    doorCells.add(`${c.l},${c.x},${c.z},${c.axis}`);
  }

  for (let i = 0; i < cfg.hazards.switch.count; i++) {
    const bound = pickDoorBoundary();
    if (!bound) break;
    openBoundaryToDoor(bound, doors.length);
    const d = doors[doors.length - 1];
    // switch on the same floor, a few cells away
    let sc = null;
    for (let tries = 0; tries < 80; tries++) {
      const x = 1 + ((rngHaz() * (W - 2)) | 0);
      const z = 1 + ((rngHaz() * (H - 2)) | 0);
      if (x === startCell[0] && z === startCell[1] && bound.l === startCell[2]) continue;
      if (x === exitCell[0] && z === exitCell[1] && bound.l === exitCell[2]) continue;
      if (Math.abs(x - bound.x) + Math.abs(z - bound.z) < 3) continue;
      sc = [x, z];
      break;
    }
    if (!sc) sc = [(bound.x + 3) % W, (bound.z + 3) % H];
    const cx = (sc[0] + 0.5) * CS;
    const cz = (sc[1] + 0.5) * CS;
    switches.push({
      id: i,
      cell: [sc[0], sc[1], bound.l],
      pos: [cx, bound.l * LH + 0.45, cz],
      radius: cfg.hazards.switch.radius,
      doorId: d.id,
      pressed: false,
    });
  }

  // timed doors on existing passages
  for (let i = 0; i < cfg.hazards.door.count; i++) {
    let placed = false;
    for (let tries = 0; tries < 200 && !placed; tries++) {
      const l = (rngHaz() * L) | 0;
      const x = 1 + ((rngHaz() * (W - 1)) | 0);
      const z = (rngHaz() * H) | 0;
      if (wallW[V(l, x, z, W, H)]) continue;
      if (doorCells.has(`${l},${x},${z},W`)) continue;
      const b = box(x * CS, l * LH + WH / 2, (z + 0.5) * CS, WT * 1.6, WH, CS * 0.94);
      const payload = { kind: 'door', doorId: doors.length, enabled: true };
      const entry = { b, payload };
      colliders.push(entry);
      doors.push({
        id: doors.length,
        b,
        entry,
        pos: [x * CS, l * LH + WH / 2, (z + 0.5) * CS],
        axis: 'W',
        level: l,
        open: true,
        mode: 'timed',
        period: cfg.hazards.door.period + rngHaz() * 2,
        closedFraction: cfg.hazards.door.closedFraction,
        phase: rngHaz() * 8,
      });
      doorCells.add(`${l},${x},${z},W`);
      placed = true;
    }
  }

  // ------------------------------------------------------- nav + smell -----
  const idx = (l, x, z) => V(l, x, z, W, H);

  function canUp(l, x, z) {
    return l < L - 1 && ceilHole[l][x * H + z] === 1 && floorHole[l + 1][x * H + z] === 1;
  }
  function canDown(l, x, z) {
    return l > 0 && floorHole[l][x * H + z] === 1 && ceilHole[l - 1][x * H + z] === 1;
  }
  function openBoundary(l, x, z, nx, nz) {
    if (nx < 0 || nz < 0 || nx >= W || nz >= H) return false;
    if (nx === x - 1) return wallW[idx(l, x, z)] === 0;
    if (nx === x + 1) return wallW[idx(l, x + 1, z)] === 0;
    if (nz === z - 1) return wallN[idx(l, x, z)] === 0;
    if (nz === z + 1) return wallN[idx(l, x, z + 1)] === 0;
    return false;
  }

  const N = L * W * H;
  const dist = new Float32Array(N).fill(-1);
  const exitN = idx(exitCell[2], exitCell[0], exitCell[1]);
  const queue = new Int32Array(N);
  let qh = 0;
  let qt = 0;
  queue[qt++] = exitN;
  dist[exitN] = 0;
  while (qh < qt) {
    const n = queue[qh++];
    const l = Math.floor(n / (W * H));
    const rem = n % (W * H);
    const x = Math.floor(rem / H);
    const z = rem % H;
    const nd = dist[n] + 1;
    const tryPush = (nl, nx, nz) => {
      if (nl < 0 || nx < 0 || nz < 0 || nl >= L || nx >= W || nz >= H) return;
      const ni = idx(nl, nx, nz);
      if (dist[ni] !== -1) return;
      dist[ni] = nd;
      queue[qt++] = ni;
    };
    for (const [dx, dz] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      if (openBoundary(l, x, z, x + dx, z + dz)) tryPush(l, x + dx, z + dz);
    }
    if (canUp(l, x, z)) tryPush(l + 1, x, z);
    if (canDown(l, x, z)) tryPush(l - 1, x, z);
  }
  const reachable = [];
  for (let i = 0; i < N; i++) if (dist[i] >= 0) reachable.push(i);

  // dead ends (degree 1) for pedagogical pheromone placement
  const deadEnds = [];
  for (let l = 0; l < L; l++) {
    for (let x = 0; x < W; x++) {
      for (let z = 0; z < H; z++) {
        let deg = 0;
        for (const [dx, dz] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ]) {
          if (openBoundary(l, x, z, x + dx, z + dz)) deg++;
        }
        if (canUp(l, x, z)) deg++;
        if (canDown(l, x, z)) deg++;
        if (deg === 1) deadEnds.push({ x, z, level: l, idx: idx(l, x, z) });
      }
    }
  }

  // ------------------------------------------------------------- start/exit --
  const startPos = {
    x: (startCell[0] + 0.5) * CS,
    y: startCell[2] * LH + 0.65,
    z: (startCell[1] + 0.5) * CS,
  };
  const exitFloor = exitCell[2] * LH;
  const exitCx = (exitCell[0] + 0.5) * CS;
  const exitCz = (exitCell[1] + 0.5) * CS;
  const bounds = [
    ['west', exitCx],
    ['east', W * CS - exitCx],
    ['north', exitCz],
    ['south', H * CS - exitCz],
  ];
  bounds.sort((a, b) => a[1] - b[1]);
  const side = bounds[0][0];
  const portalOffset = CS * 0.34;
  const portal = {
    x: exitCx + (side === 'west' ? -portalOffset : side === 'east' ? portalOffset : 0),
    y: exitFloor + 1.25,
    z: exitCz + (side === 'north' ? -portalOffset : side === 'south' ? portalOffset : 0),
  };

  const exit = {
    cell: exitCell,
    level: exitCell[2],
    pos: portal,
    center: { x: exitCx, y: exitFloor + 1.25, z: exitCz },
    radius: cfg.maze.exitRadius,
    side,
    floorY: exitFloor,
    wall: {
      x: side === 'west' ? 0 : side === 'east' ? W * CS : exitCx,
      z: side === 'north' ? 0 : side === 'south' ? H * CS : exitCz,
    },
  };
  const start = {
    cell: startCell,
    level: startCell[2],
    pos: startPos,
    radius: cfg.maze.startPadRadius,
    floorY: startCell[2] * LH,
  };
  const starts = startCells.map((c) => ({
    cell: c,
    level: c[2],
    pos: { x: (c[0] + 0.5) * CS, y: c[2] * LH + 0.65, z: (c[1] + 0.5) * CS },
    radius: cfg.maze.startPadRadius,
    floorY: c[2] * LH,
  }));
  if (!starts.some((s) => s.cell[0] === startCell[0] && s.cell[1] === startCell[1] && s.cell[2] === startCell[2])) {
    starts.unshift(start);
  }

  // --------------------------------------------------------------- hub ------
  // The first objective: all four flies must find the middle of the starting
  // floor. It is a real, BFS-reachable cell with a beacon and its own odour.
  const hubFloorY = hubCell[2] * LH;
  const hub = {
    cell: hubCell,
    level: hubCell[2],
    pos: {
      x: (hubCell[0] + 0.5) * CS,
      y: hubFloorY + 0.75,
      z: (hubCell[1] + 0.5) * CS,
    },
    radius: cfg.maze.hubRadius,
    floorY: hubFloorY,
  };
  const hubDist = new Float32Array(L * W * H).fill(-1);
  const hIdx = (l, x, z) => (l * W + x) * H + z;
  {
    const startIdx = hIdx(hubCell[2], hubCell[0], hubCell[1]);
    const q = [startIdx];
    hubDist[startIdx] = 0;
    for (let head = 0; head < q.length; head++) {
      const n = q[head];
      const l = Math.floor(n / (W * H));
      if (l !== hubCell[2]) continue;
      const rem = n % (W * H);
      const x = Math.floor(rem / H);
      const z = rem % H;
      for (const [dx, dz] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const nx = x + dx;
        const nz = z + dz;
        if (!openBoundary(l, x, z, nx, nz)) continue;
        const ni = hIdx(l, nx, nz);
        if (hubDist[ni] >= 0) continue;
        hubDist[ni] = hubDist[n] + 1;
        q.push(ni);
      }
    }
  }

  const hubGradientAt = (x, y, z) => {
    const c = cellAt(x, y, z);
    if (c.l !== hubCell[2]) {
      // off the starting floor: smell pulls back toward the hub's height
      return {
        x: 0,
        y: hubCell[2] > c.l ? 1 : -1,
        z: 0,
        dist: 99,
        strength: 0.5,
      };
    }
    const d0 = hubDist[c.idx];
    if (d0 < 0) return { x: 0, y: 0, z: 0, dist: 99, strength: 0 };
    let gx = 0;
    let gz = 0;
    for (const [dx, dz] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const nx = c.x + dx;
      const nz = c.z + dz;
      if (!openBoundary(c.l, c.x, c.z, nx, nz)) continue;
      const d = hubDist[hIdx(c.l, nx, nz)];
      if (d < 0) continue;
      gx += dx * (d0 - d);
      gz += dz * (d0 - d);
    }
    const len = Math.hypot(gx, gz) || 1;
    return {
      x: gx / len,
      y: 0,
      z: gz / len,
      dist: d0,
      strength: 1 - clamp(d0 / (W * H * 0.45), 0, 1),
    };
  };

  // ------------------------------------------------------------- helpers ----
  const cellAt = (x, y, z) => {
    const l = clamp(Math.floor((y + 0.15) / LH), 0, L - 1);
    const cx = clamp(Math.floor(x / CS), 0, W - 1);
    const cz = clamp(Math.floor(z / CS), 0, H - 1);
    return { l, x: cx, z: cz, idx: idx(l, cx, cz) };
  };

  const centerOf = (l, x, z) => ({
    x: (x + 0.5) * CS,
    y: l * LH + 0.9,
    z: (z + 0.5) * CS,
  });

  /** Discrete odour gradient at a world position (unit-ish, plus distance). */
  const gradientAt = (x, y, z, t = 0, windScale = 1) => {
    const c = cellAt(x, y, z);
    const d0 = dist[c.idx];
    if (d0 < 0) return { x: 0, y: 0, z: 0, dist: 99, strength: 0 };
    const gather = (nx, nz, nl, dirX, dirY, dirZ) => {
      if (nl !== c.l) {
        if (nl > c.l && !canUp(c.l, c.x, c.z)) return null;
        if (nl < c.l && !canDown(c.l, c.x, c.z)) return null;
      } else if (!openBoundary(c.l, c.x, c.z, nx, nz)) {
        return null;
      }
      const d = dist[idx(nl, nx, nz)];
      if (d < 0) return null;
      return { dx: dirX * (d0 - d), dy: dirY * (d0 - d) * 0.8, dz: dirZ * (d0 - d) };
    };
    let gx = 0;
    let gy = 0;
    let gz = 0;
    const ns = [
      gather(c.x + 1, c.z, c.l, 1, 0, 0),
      gather(c.x - 1, c.z, c.l, -1, 0, 0),
      gather(c.x, c.z + 1, c.l, 0, 0, 1),
      gather(c.x, c.z - 1, c.l, 0, 0, -1),
      canUp(c.l, c.x, c.z) ? gather(c.x, c.z, c.l + 1, 0, 1, 0) : null,
      canDown(c.l, c.x, c.z) ? gather(c.x, c.z, c.l - 1, 0, -1, 0) : null,
    ];
    for (const n of ns) {
      if (!n) continue;
      gx += n.dx;
      gy += n.dy;
      gz += n.dz;
    }
    let len = Math.hypot(gx, gy, gz);
    if (len < 1e-5) return { x: 0, y: 0, z: 0, dist: d0, strength: 0 };
    gx /= len;
    gy /= len;
    gz /= len;
    // wind swirl: rotate the horizontal smell vector
    if (windScale > 0) {
      const ang = Math.sin(c.x * 0.63 + c.z * 0.51 + t * 0.35) * cfg.maze.windSwirl * 0.55 * windScale;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const nx = gx * ca + gz * sa;
      const nz = -gx * sa + gz * ca;
      gx = nx;
      gz = nz;
    }
    return { x: gx, y: gy, z: gz, dist: d0, strength: 1 - clamp(d0 / (W * H * 0.5), 0, 1) };
  };

  /** Six directional danger samples around a cell, for pheromone sensors. */
  const dangerAround = (x, y, z, danger) => {
    const c = cellAt(x, y, z);
    const out = new Float32Array(cfg.sensors.pheromoneDirs);
    if (!danger) return out;
    const dirs = [
      [1, 0, 0],
      [-1, 0, 0],
      [0, 0, 1],
      [0, 0, -1],
      [0, 1, 0],
      [0, -1, 0],
    ];
    for (let i = 0; i < 6; i++) {
      const [dx, dy, dz] = dirs[i];
      const nx = c.x + dx;
      const nz = c.z + dz;
      const nl = c.l + (dy !== 0 ? dy : 0);
      if (dx !== 0 || dz !== 0) {
        if (!openBoundary(c.l, c.x, c.z, nx, nz)) continue;
      } else if (dy > 0 && !canUp(c.l, c.x, c.z)) continue;
      else if (dy < 0 && !canDown(c.l, c.x, c.z)) continue;
      out[i] = danger[idx(nl, nx, nz)] || 0;
    }
    return out;
  };

  const hash = new SpatialHash(4);
  for (const e of colliders) hash.insert(e.b, e);

  const maze = {
    seed,
    cfg,
    width: W,
    depth: H,
    levels: L,
    cell: CS,
    levelHeight: LH,
    wallHeight: WH,
    floorThickness: FT,
    wallW,
    wallN,
    floorHole,
    ceilHole,
    walls,
    floors,
    ceilings,
    props,
    tunnels,
    vents,
    drops,
    gaps,
    shafts,
    hazards,
    doors,
    switches,
    colliders,
    hash,
    start,
    starts,
    hub,
    hubDist,
    hubGradientAt,
    exit,
    dist,
    reachable,
    deadEnds,
    openBoundary,
    canUp,
    canDown,
    idx,
    cellAt,
    centerOf,
    gradientAt,
    dangerAround,
    exitIdx: exitN,
    exitDistanceAt(x, y, z) {
      const c = cellAt(x, y, z);
      return dist[c.idx];
    },
    worldSize: { w: W * CS, h: L * LH + WH, d: H * CS },
    hazardAtTime(h, time) {
      if (h.type === 'hand') {
        const phase = (time + h.phase) % h.period;
        const active = phase > h.telegraph && phase < h.telegraph + h.down;
        const t = active ? (phase - h.telegraph) / h.down : 0;
        return { active, t };
      }
      if (h.type === 'fan') return { spin: time * h.speed };
      if (h.type === 'door') {
        const phase = (time + h.phase) % h.period;
        const open = phase > h.period * h.closedFraction;
        return { open };
      }
      return null;
    },
  };

  return maze;
}

function mazeFloorY(l, LH) {
  return l * LH;
}

/** Compact, deterministic layout for saving (seed + dimensions + walls). */
export function mazeLayoutJSON(maze) {
  const bits = (arr) => {
    let s = '';
    for (let i = 0; i < arr.length; i += 8) {
      let v = 0;
      for (let b = 0; b < 8 && i + b < arr.length; b++) v |= arr[i + b] << b;
      s += v.toString(16).padStart(2, '0');
    }
    return s;
  };
  return {
    format: 'flymaze.layout/1',
    seed: maze.seed,
    width: maze.width,
    depth: maze.depth,
    levels: maze.levels,
    cell: maze.cell,
    levelHeight: maze.levelHeight,
    start: maze.start.cell,
    starts: maze.starts.map((s) => s.cell),
    hub: maze.hub.cell,
    exit: maze.exit.cell,
    wallsW: bits(maze.wallW),
    wallsN: bits(maze.wallN),
    shafts: maze.shafts.map((s) => [s.x, s.z, s.from, s.to, +s.radius.toFixed(2), s.kind]),
    hazards: maze.hazards.map((h) => [h.type, h.cell[0], h.cell[1], h.level]),
    switches: maze.switches.map((s) => [s.cell[0], s.cell[1], s.cell[2], s.doorId]),
    doors: maze.doors.map((d) => [d.axis, d.level, d.mode, +d.pos[0].toFixed(2), +d.pos[2].toFixed(2)]),
    props: maze.props.length,
    generatedBy: 'flymaze.world.maze',
  };
}

export function shortestPath(maze) {
  // Reconstruct a route from start to exit through the BFS tree (for ghosts/HUD).
  const { width: W, depth: H, levels: L } = maze;
  const idx = (l, x, z) => (l * W + x) * H + z;
  const sx = maze.start.cell[0];
  const sz = maze.start.cell[1];
  const sl = maze.start.cell[2];
  const nodes = [];
  let l = sl;
  let x = sx;
  let z = sz;
  for (let guard = 0; guard < 5000; guard++) {
    nodes.push([x, z, l]);
    if (l === maze.exit.cell[2] && x === maze.exit.cell[0] && z === maze.exit.cell[1]) break;
    let best = maze.dist[idx(l, x, z)];
    let next = null;
    for (const [dx, dz] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const nx = x + dx;
      const nz = z + dz;
      if (!maze.openBoundary(l, x, z, nx, nz)) continue;
      const d = maze.dist[idx(l, nx, nz)];
      if (d >= 0 && d < best) {
        best = d;
        next = [nx, nz, l];
      }
    }
    if (maze.canUp(l, x, z)) {
      const d = maze.dist[idx(l + 1, x, z)];
      if (d >= 0 && d < best) {
        best = d;
        next = [x, z, l + 1];
      }
    }
    if (maze.canDown(l, x, z)) {
      const d = maze.dist[idx(l - 1, x, z)];
      if (d >= 0 && d < best) {
        best = d;
        next = [x, z, l - 1];
      }
    }
    if (!next) break;
    [x, z, l] = next;
  }
  return nodes;
}

export { V as cellIndex, wrapPi };
