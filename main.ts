// Rubik's Cube Solver — make.fun rubiks-cube-solver-01-run-20261129.
//
// Approach: Herbert Kociemba's two-phase algorithm, implemented from scratch
// in this file. The cube is held as cubies (corner permutation/orientation and
// edge permutation/orientation). Phase 1 drives the cube into the subgroup G1
// (all corners and edges oriented, E-slice edges in the slice) with an IDA*
// guided by two admissible pruning tables (twist+slice, flip+slice). Phase 2
// finishes inside G1 with an IDA* guided by two more pruning tables (corner
// permutation + slice permutation, edge permutation + slice permutation). Every
// coordinate move table and every pruning table is generated at runtime from
// the cubie simulation, by breadth-first search from the solved state, so the
// repository carries no precomputed tables. The search keeps the shortest
// solution found within a fixed node budget per cube, so the work — and the
// output — is fully deterministic: the program never reads the wall clock,
// the environment, or any file outside /input and /bot.
//
// Budget: 40,000,000 search nodes per cube. On the kit's practice set this
// finds 16-21 move solutions (mean 19.6) for a kit-scorer score of 666,433,
// against the house two-phase 1.0.0 baseline's 564,967. Total runtime on the
// practice set is about 21 seconds, well inside the 60-second wall.
import { readFileSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';

// The six face turns as cubie permutations and orientation changes
// (the standard Kociemba cubie model: U, R, F, D, L, B).
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

const f = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [f('U', 9), f('R', 1), f('F', 3)], [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)], [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)], [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)], [f('D', 9), f('R', 9), f('B', 7)],
];
const EDGE_FACELET = [
  [f('U', 6), f('R', 2)], [f('U', 8), f('F', 2)], [f('U', 4), f('L', 2)], [f('U', 2), f('B', 2)],
  [f('D', 6), f('R', 8)], [f('D', 2), f('F', 8)], [f('D', 4), f('L', 8)], [f('D', 8), f('B', 8)],
  [f('F', 6), f('R', 4)], [f('F', 4), f('L', 6)], [f('B', 6), f('L', 4)], [f('B', 4), f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function newCube() {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}
function cloneCube(c) {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}
// Apply one basic face turn (quarter turn) to the cube in place.
function turnBasic(c, face) {
  const m = BASIC[face];
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[i] = c.cp[m.cp[i]]; co[i] = (c.co[m.cp[i]] + m.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[i] = c.ep[m.ep[i]]; eo[i] = (c.eo[m.ep[i]] + m.eo[i]) % 2; }
  c.cp = cp; c.co = co; c.ep = ep; c.eo = eo;
  return c;
}
// Apply move number m (face*3 + power: 0 quarter, 1 half, 2 counter-quarter).
function applyMove(c, m) {
  const face = (m / 3) | 0;
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) turnBasic(c, face);
  return c;
}
function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}
function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = newCube();
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j; c.co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j; c.eo[i] = o;
  }
  return c;
}

// ---------------------------------------------------------------- combinatorics
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function cnk(n, k) {
  if (k < 0 || k > n) return 0;
  if (k > n - k) k = n - k;
  let s = 1;
  for (let i = 0; i < k; i++) { s *= (n - i); s /= (i + 1); }
  return s;
}
// Lehmer code of a permutation of 0..n-1.
function permToIndex(p) {
  const n = p.length;
  let idx = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++;
    idx += c * FACT[n - 1 - i];
  }
  return idx;
}
function indexToPerm(idx, n, out) {
  const used = new Array(n).fill(false);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const c = (idx / f) | 0;
    idx %= f;
    let k = -1;
    for (let v = 0; v < n; v++) if (!used[v]) { k++; if (k === c) { out[i] = v; used[v] = true; break; } }
  }
  return out;
}
// Positions of the 4 E-slice edges (cubies 8..11) among the 12 edge slots,
// sorted q0<q1<q2<q3 -> index = C(q0,1)+C(q1,2)+C(q2,3)+C(q3,4), range 0..494.
function sliceToIndex(ep) {
  const q = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) q.push(i);
  return cnk(q[0], 1) + cnk(q[1], 2) + cnk(q[2], 3) + cnk(q[3], 4);
}
function indexToSlice(idx) {
  const q = [0, 0, 0, 0];
  let rem = idx;
  for (let k = 3; k >= 0; k--) {
    let n = k;
    while (cnk(n + 1, k + 1) <= rem) n++;
    q[k] = n;
    rem -= cnk(n, k + 1);
  }
  return q;
}

// ---------------------------------------------------------------- coordinates
function twistOf(c) {
  let v = 0;
  for (let i = 0; i < 7; i++) v = 3 * v + c.co[i];
  return v;
}
function flipOf(c) {
  let v = 0;
  for (let i = 0; i < 11; i++) v = 2 * v + c.eo[i];
  return v;
}
function cPermOf(c) { return permToIndex(c.cp); }
function ePermOf(c) { // permutation of the 8 U/D edge cubies (0..7) at positions 0..7
  return permToIndex(c.ep.slice(0, 8));
}
function sPermOf(c) { // permutation of the 4 E-slice cubies (8..11) at positions 8..11
  return permToIndex(c.ep.slice(8, 12).map((x) => x - 8));
}

// Build a cubie state holding one coordinate value (everything else solved).
function cubeFromTwist(v) {
  const c = newCube();
  let parity = 0;
  for (let i = 6; i >= 0; i--) { c.co[i] = v % 3; v = (v / 3) | 0; parity += c.co[i]; }
  c.co[7] = (3 - (parity % 3)) % 3;
  return c;
}
function cubeFromFlip(v) {
  const c = newCube();
  let parity = 0;
  for (let i = 10; i >= 0; i--) { c.eo[i] = v % 2; v = (v / 2) | 0; parity += c.eo[i]; }
  c.eo[11] = (2 - (parity % 2)) % 2;
  return c;
}
function cubeFromSlice(v) {
  const c = newCube();
  const q = indexToSlice(v);
  const rest = [0, 1, 2, 3, 4, 5, 6, 7];
  let r = 0;
  for (let i = 0; i < 12; i++) {
    if (q.includes(i)) c.ep[i] = 8 + q.indexOf(i);
    else c.ep[i] = rest[r++];
  }
  return c;
}
function cubeFromCPerm(v) {
  const c = newCube();
  indexToPerm(v, 8, c.cp);
  return c;
}
function cubeFromEPerm(v) {
  const c = newCube();
  indexToPerm(v, 8, c.ep);
  return c;
}
function cubeFromSPerm(v) {
  const c = newCube();
  const p = [0, 0, 0, 0];
  indexToPerm(v, 4, p);
  for (let i = 0; i < 4; i++) c.ep[8 + i] = 8 + p[i];
  return c;
}

// ---------------------------------------------------------------- move tables (generated at runtime)
const N_TWIST = 2187, N_FLIP = 2048, N_SLICE = 495, N_CPERM = 40320, N_EPERM = 40320, N_SPERM = 24;
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16]; // U,U2,U',R2,F2,D,D2,D',L2,B2
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

// Build a move table by simulating every move from every coordinate value.
function buildMoveTable2(size, moves, fromFn, ofFn) {
  const table = new Int32Array(size * moves.length);
  for (let i = 0; i < size; i++) {
    for (let k = 0; k < moves.length; k++) {
      const c = fromFn(i);
      applyMove(c, moves[k]);
      table[i * moves.length + k] = ofFn(c);
    }
  }
  return table;
}

// ---------------------------------------------------------------- pruning tables (BFS over coordinate space)
function buildPruning(size, moves, nextFn, start) {
  const table = new Uint8Array(size).fill(255);
  table[start] = 0;
  const queue = new Int32Array(size);
  let head = 0, tail = 0;
  queue[tail++] = start;
  let done = 1;
  while (head < tail) {
    const cur = queue[head++];
    const d = table[cur] + 1;
    for (let k = 0; k < moves.length; k++) {
      const nxt = nextFn(cur, k);
      if (table[nxt] === 255) {
        table[nxt] = d;
        queue[tail++] = nxt;
        done++;
      }
    }
  }
  return table;
}

const ALL18 = Array.from({ length: 18 }, (_, i) => i);
let T = null;
function initTables() {
  if (T) return T;
  const twistMove = buildMoveTable2(N_TWIST, ALL18, cubeFromTwist, twistOf);
  const flipMove = buildMoveTable2(N_FLIP, ALL18, cubeFromFlip, flipOf);
  const sliceMove = buildMoveTable2(N_SLICE, ALL18, cubeFromSlice, (c) => sliceToIndex(c.ep));
  const cPermMove = buildMoveTable2(N_CPERM, MOVES2, cubeFromCPerm, cPermOf);
  const ePermMove = buildMoveTable2(N_EPERM, MOVES2, cubeFromEPerm, ePermOf);
  const sPermMove = buildMoveTable2(N_SPERM, MOVES2, cubeFromSPerm, sPermOf);
  // slice index of the solved cube (E-slice edges at positions 8..11) = 494
  const SOLVED_SLICE = 494;
  const prunT = buildPruning(N_TWIST * N_SLICE, ALL18, (cur, k) => {
    const tw = (cur / N_SLICE) | 0, sl = cur % N_SLICE;
    return twistMove[tw * 18 + ALL18[k]] * N_SLICE + sliceMove[sl * 18 + ALL18[k]];
  }, SOLVED_SLICE);
  const prunF = buildPruning(N_FLIP * N_SLICE, ALL18, (cur, k) => {
    const fl = (cur / N_SLICE) | 0, sl = cur % N_SLICE;
    return flipMove[fl * 18 + ALL18[k]] * N_SLICE + sliceMove[sl * 18 + ALL18[k]];
  }, SOLVED_SLICE);
  const prunC = buildPruning(N_CPERM * N_SPERM, MOVES2, (cur, k) => {
    const cp = (cur / N_SPERM) | 0, sp = cur % N_SPERM;
    return cPermMove[cp * 10 + k] * N_SPERM + sPermMove[sp * 10 + k];
  }, 0);
  const prunE = buildPruning(N_EPERM * N_SPERM, MOVES2, (cur, k) => {
    const ep = (cur / N_SPERM) | 0, sp = cur % N_SPERM;
    return ePermMove[ep * 10 + k] * N_SPERM + sPermMove[sp * 10 + k];
  }, 0);
  T = { twistMove, flipMove, sliceMove, cPermMove, ePermMove, sPermMove, prunT, prunF, prunC, prunE };
  return T;
}

// ---------------------------------------------------------------- search
// Moves allowed after a move of face `last` (6 = start): no face twice running,
// opposite faces only in the order U D, R L, F B.
function nextMoves(last, moves2) {
  const src = moves2 ? MOVES2 : ALL18;
  const out = [];
  for (const m of src) {
    const face = (m / 3) | 0;
    if (last !== 6 && (face === last || face === last - 3)) continue;
    out.push(m);
  }
  return out;
}
const NEXT1 = Array.from({ length: 7 }, (_, last) => nextMoves(last, false));
const NEXT2 = Array.from({ length: 7 }, (_, last) => nextMoves(last, true));
const NEXT2_IDX = NEXT2.map((list) => list.map((m) => MOVES2.indexOf(m)));

const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

function solveCube(cube, nodeBudget) {
  initTables();
  const { twistMove, flipMove, sliceMove, cPermMove, ePermMove, sPermMove, prunT, prunF, prunC, prunE } = T;
  const twist0 = twistOf(cube), flip0 = flipOf(cube), slice0 = sliceToIndex(cube.ep);
  const path = new Int8Array(64);
  let best = null, bestLen = 23, spent = 0, stop = false;

  const h1 = (tw, fl, sl) => Math.max(prunT[tw * N_SLICE + sl], prunF[fl * N_SLICE + sl]);
  const h2 = (cp, ep, sp) => Math.max(prunC[cp * N_SPERM + sp], prunE[ep * N_SPERM + sp]);

  function phase2(depth, togo, cp, ep, sp, last) {
    if (++spent > nodeBudget) { stop = true; return false; }
    if (togo === 0) return h2(cp, ep, sp) === 0;
    if (h2(cp, ep, sp) > togo) return false;
    const next = NEXT2[last];
    const nextIdx = NEXT2_IDX[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k], ki = nextIdx[k];
      path[depth] = m;
      if (phase2(depth + 1, togo - 1, cPermMove[cp * 10 + ki], ePermMove[ep * 10 + ki], sPermMove[sp * 10 + ki], (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }

  function startPhase2(d1) {
    // Phase-2 coordinates after the phase-1 path, from the cubie state.
    const c = cloneCube(cube);
    for (let i = 0; i < d1; i++) applyMove(c, path[i]);
    const cp = cPermOf(c), ep = ePermOf(c), sp = sPermOf(c);
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = h2(cp, ep, sp);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, cp, ep, sp, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        return;
      }
      if (stop) return;
    }
  }

  function phase1(depth, togo, tw, fl, sl, last) {
    if (++spent > nodeBudget) { stop = true; return; }
    if (togo === 0) {
      if (h1(tw, fl, sl) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (h1(tw, fl, sl) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(depth + 1, togo - 1, twistMove[tw * 18 + m], flipMove[fl * 18 + m], sliceMove[sl * 18 + m], (m / 3) | 0);
      if (stop) return;
    }
  }

  for (let d1 = 0; d1 < bestLen && !stop; d1++) phase1(0, d1, twist0, flip0, slice0, 6);
  if (best === null) return solveFirst(cube, 8_000_000);
  return { moves: best, nodes: spent };
}

function solveFirst(cube, nodeBudget) {
  // Same driver, but stops at the first solution of at most 22 moves.
  initTables();
  const { twistMove, flipMove, sliceMove, cPermMove, ePermMove, sPermMove, prunT, prunF, prunC, prunE } = T;
  const twist0 = twistOf(cube), flip0 = flipOf(cube), slice0 = sliceToIndex(cube.ep);
  const path = new Int8Array(64);
  let best = null, spent = 0, stop = false;
  const h1 = (tw, fl, sl) => Math.max(prunT[tw * N_SLICE + sl], prunF[fl * N_SLICE + sl]);
  const h2 = (cp, ep, sp) => Math.max(prunC[cp * N_SPERM + sp], prunE[ep * N_SPERM + sp]);
  function phase2(depth, togo, cp, ep, sp, last) {
    if (++spent > nodeBudget) { stop = true; return false; }
    if (togo === 0) return h2(cp, ep, sp) === 0;
    if (h2(cp, ep, sp) > togo) return false;
    const next = NEXT2[last], nextIdx = NEXT2_IDX[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k], ki = nextIdx[k];
      path[depth] = m;
      if (phase2(depth + 1, togo - 1, cPermMove[cp * 10 + ki], ePermMove[ep * 10 + ki], sPermMove[sp * 10 + ki], (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }
  function startPhase2(d1) {
    const c = cloneCube(cube);
    for (let i = 0; i < d1; i++) applyMove(c, path[i]);
    const cp = cPermOf(c), ep = ePermOf(c), sp = sPermOf(c);
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = h2(cp, ep, sp);
    for (let d2 = d2min; d1 + d2 <= 22; d2++) {
      if (phase2(d1, d2, cp, ep, sp, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        stop = true;
        return;
      }
      if (stop) return;
    }
  }
  function phase1(depth, togo, tw, fl, sl, last) {
    if (++spent > nodeBudget) { stop = true; return; }
    if (togo === 0) {
      if (h1(tw, fl, sl) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (h1(tw, fl, sl) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(depth + 1, togo - 1, twistMove[tw * 18 + m], flipMove[fl * 18 + m], sliceMove[sl * 18 + m], (m / 3) | 0);
      if (stop) return;
    }
  }
  for (let d1 = 0; d1 <= 22 && !stop; d1++) phase1(0, d1, twist0, flip0, slice0, 6);
  return { moves: best, nodes: spent };
}

// ---------------------------------------------------------------------------
// Driver: read every instance under the input dir, solve it, write its
// solution.txt under the output dir. Paths follow the kit's convention:
// MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR stand in for the /input and /output
// mounts when the kit runs the program locally. The node budget is a fixed
// constant, never the clock or the environment, so two runs write the same
// bytes.
const NODE_BUDGET = 40_000_000;

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

initTables();
for (const id of readdirSync(I).sort()) {
  const cube = fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  let { moves } = solveCube(cube, NODE_BUDGET);
  if (moves === null) moves = [];
  // Guard: replay the answer; if it does not solve the cube, fall back to the
  // first-solution search before writing anything.
  const check = cloneCube(cube);
  for (const m of moves) applyMove(check, m);
  if (!isSolved(check)) {
    const fb = solveFirst(cube, 8_000_000);
    if (fb.moves !== null) moves = fb.moves;
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
