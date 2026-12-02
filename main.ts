// Rubik's Cube solver for make.fun rubiks-cube-solver-01-run-20261129.
//
// Herbert Kociemba's two-phase algorithm, implemented from scratch in plain
// JavaScript (Node 22 runs this .ts file as-is; no type syntax is used).
// One run answers all 10 instances in /input/<id>/cube.txt, writing
// /output/<id>/solution.txt for each.
//
// How it beats the house baseline (cubejs two-phase, first solution <= 22
// moves): the baseline stops at its first solution. This solver keeps
// searching after the first solution, within a fixed NODE budget shared
// across the set, and keeps the shortest solution found. Node budgets make
// the run deterministic: two executions write the same bytes, because no
// clock, no randomness and no environment input is ever read.
//
//   node main.ts            (MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR override
//                            /input and /output, as the kit's starter does)
//
// Layout of the file:
//   1. cube model (cubie form, face turns, facelet parsing)
//   2. coordinates (twist, flip, FRtoBR, URFtoDLF, URtoDF, URtoUL, UBtoDF)
//   3. move tables and BFS pruning tables, built once at startup
//   4. the two-phase IDA* search
//   5. driver: shared node pool over the set, answer files

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// ---------------------------------------------------------------- 1. cube

const FACES = 'URFDLB';
// Corners URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB; edges UR, UF, UL, UB, DR,
// DF, DL, DB, FR, FL, BL, BR.
const URF = 0, UFL = 1, ULB = 2, UBR = 3, DFR = 4, DLF = 5, DBL = 6, DRB = 7;
const UR = 0, UF = 1, UL = 2, UB = 3, DR = 4, DF = 5, DL = 6, DB = 7, FR = 8, FL = 9, BL = 10, BR = 11;

// The six clockwise face turns as cubie permutations and orientation deltas.
// A turn is read as: the cubie now at position `to` came from position
// `cp[to]` (resp. `ep[to]`), twisted by `co[to]` (resp. `eo[to]`).
const BASIC = [
  { cp: [UBR, URF, UFL, ULB, DFR, DLF, DBL, DRB], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UB, UR, UF, UL, DR, DF, DL, DB, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [DFR, UFL, ULB, URF, DRB, DLF, DBL, UBR], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [FR, UF, UL, UB, BR, DF, DL, DB, DR, FL, BL, UR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [UFL, DLF, ULB, UBR, URF, DFR, DBL, DRB], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [UR, FL, UL, UB, DR, FR, DL, DB, UF, DF, BL, BR], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [URF, UFL, ULB, UBR, DLF, DBL, DRB, DFR], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UR, UF, UL, UB, DF, DL, DB, DR, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [URF, ULB, DBL, UBR, DFR, UFL, DLF, DRB], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [UR, UF, BL, UB, DR, DF, FL, DB, FR, UL, DL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [URF, UFL, UBR, DRB, DFR, DLF, ULB, DBL], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [UR, UF, UL, BR, DR, DF, DL, BL, FR, FL, UB, DB], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];

// Move numbers: face * 3 + power (0 quarter, 1 half, 2 counter-quarter).
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// The 18 moves as composed cubie permutations, built from the face turns.
const MOVES = [];
{
  const id = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
  const compose = (a, b) => { // a after b (apply b, then a), corner and edge parts
    const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
    for (let to = 0; to < 8; to++) { const f = b.cp[to]; cp[to] = a.cp[f]; co[to] = (a.co[f] + b.co[to]) % 3; }
    for (let to = 0; to < 12; to++) { const f = b.ep[to]; ep[to] = a.ep[f]; eo[to] = (a.eo[f] + b.eo[to]) % 2; }
    return { cp, co, ep, eo };
  };
  for (let f = 0; f < 6; f++) {
    let acc = id;
    for (let p = 0; p < 3; p++) { acc = compose(BASIC[f], acc); MOVES.push(acc); }
  }
}

// A cube in cubie form. `multiply(m)` replaces this cube by this * m.
class Cube {
  constructor(o) {
    this.cp = o ? o.cp.slice() : [0, 1, 2, 3, 4, 5, 6, 7];
    this.co = o ? o.co.slice() : [0, 0, 0, 0, 0, 0, 0, 0];
    this.ep = o ? o.ep.slice() : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    this.eo = o ? o.eo.slice() : [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }
  clone() { return new Cube(this); }
  multiply(m) {
    const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
    for (let to = 0; to < 8; to++) { const f = m.cp[to]; cp[to] = this.cp[f]; co[to] = (this.co[f] + m.co[to]) % 3; }
    for (let to = 0; to < 12; to++) { const f = m.ep[to]; ep[to] = this.ep[f]; eo[to] = (this.eo[f] + m.eo[to]) % 2; }
    this.cp = cp; this.co = co; this.ep = ep; this.eo = eo;
    return this;
  }
  turn(m) { return this.multiply(MOVES[m]); }
  apply(moves) { for (const m of moves) this.turn(m); return this; }
  // Half multiplications, used while building move tables: only the half a
  // coordinate reads needs to move.
  cornerMultiply(m) {
    const cp = new Array(8), co = new Array(8);
    for (let to = 0; to < 8; to++) { const f = m.cp[to]; cp[to] = this.cp[f]; co[to] = (this.co[f] + m.co[to]) % 3; }
    this.cp = cp; this.co = co;
    return this;
  }
  edgeMultiply(m) {
    const ep = new Array(12), eo = new Array(12);
    for (let to = 0; to < 12; to++) { const f = m.ep[to]; ep[to] = this.ep[f]; eo[to] = (this.eo[f] + m.eo[to]) % 2; }
    this.ep = ep; this.eo = eo;
    return this;
  }
  isSolved() {
    for (let i = 0; i < 8; i++) if (this.cp[i] !== i || this.co[i] !== 0) return false;
    for (let i = 0; i < 12; i++) if (this.ep[i] !== i || this.eo[i] !== 0) return false;
    return true;
  }
}

// Facelet positions of each cubie (Kociemba's order: faces U, R, F, D, L, B,
// nine facelets each, read row by row as seen from outside).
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

/** The cube a 54-letter facelet string names, or null when it names none. */
function cubeFromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = new Cube();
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
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  return c;
}

// ---------------------------------------------------------------- 2. coordinates

const cnk = (n, k) => {
  if (n < k || k < 0) return 0;
  if (k > n / 2) k = n - k;
  let s = 1;
  for (let i = n, j = 1; i !== n - k; i--, j++) { s *= i; s /= j; }
  return s;
};
const factorial = (n) => { let r = 1; for (let i = 2; i <= n; i++) r *= i; return r; };
const rotateLeft = (a, l, r) => { const t = a[l]; for (let i = l; i < r; i++) a[i] = a[i + 1]; a[r] = t; };
const rotateRight = (a, l, r) => { const t = a[r]; for (let i = r; i > l; i--) a[i] = a[i - 1]; a[l] = t; };

// Corner orientation as a base-3 number over co[0..6] (co[7] follows).
const twistCoord = {
  get(c) { let v = 0; for (let i = 0; i <= 6; i++) v = 3 * v + c.co[i]; return v; },
  set(c, v) {
    let parity = 0;
    for (let i = 6; i >= 0; i--) { const o = v % 3; v = (v / 3) | 0; c.co[i] = o; parity += o; }
    c.co[7] = (3 - (parity % 3)) % 3;
    return c;
  },
};
// Edge orientation as a base-2 number over eo[0..10] (eo[11] follows).
const flipCoord = {
  get(c) { let v = 0; for (let i = 0; i <= 10; i++) v = 2 * v + c.eo[i]; return v; },
  set(c, v) {
    let parity = 0;
    for (let i = 10; i >= 0; i--) { const o = v % 2; v = (v / 2) | 0; c.eo[i] = o; parity += o; }
    c.eo[11] = (2 - (parity % 2)) % 2;
    return c;
  },
};

// A permutation coordinate: where the cubies `start..end` sit, and in what
// order. The index is (combination of their positions) * (n!) + (Lehmer code
// of their relative order). `fromEnd` counts the combination from the far
// end of the line, which puts the E-slice positions at combination 0 — the
// trick that makes the phase-2 E-slice coordinate a plain permutation.
function permCoord(corners, start, end, fromEnd = false) {
  const n = end - start + 1; // tracked cubies
  const maxB = factorial(n);
  const maxAll = corners ? 7 : 11;
  const name = corners ? 'cp' : 'ep';
  const our = new Array(n);
  return {
    size: cnk(maxAll + 1, n) * maxB,
    get(cube) {
      const perm = cube[name];
      for (let i = 0; i < n; i++) our[i] = -1;
      let a = 0, b = 0, x = 0;
      if (fromEnd) {
        for (let j = maxAll; j >= 0; j--) {
          if (start <= perm[j] && perm[j] <= end) { a += cnk(maxAll - j, x + 1); our[n - 1 - x] = perm[j]; x++; }
        }
      } else {
        for (let j = 0; j <= maxAll; j++) {
          if (start <= perm[j] && perm[j] <= end) { a += cnk(j, x + 1); our[x] = perm[j]; x++; }
        }
      }
      for (let j = n - 1; j >= 0; j--) {
        let k = 0;
        while (our[j] !== start + j) { rotateLeft(our, 0, j); k++; }
        b = (j + 1) * b + k;
      }
      return a * maxB + b;
    },
    set(cube, index) {
      for (let i = 0; i < n; i++) our[i] = i + start;
      let b = index % maxB;
      let a = (index / maxB) | 0;
      const perm = cube[name];
      for (let i = 0; i <= maxAll; i++) perm[i] = -1;
      for (let j = 1; j <= n - 1; j++) {
        let k = b % (j + 1);
        b = (b / (j + 1)) | 0;
        while (k > 0) { rotateRight(our, 0, j); k--; }
      }
      let x = n - 1;
      if (fromEnd) {
        for (let j = 0; j <= maxAll; j++) {
          const cc = cnk(maxAll - j, x + 1);
          if (a - cc >= 0) { perm[j] = our[n - 1 - x]; a -= cc; x--; }
        }
      } else {
        for (let j = maxAll; j >= 0; j--) {
          const cc = cnk(j, x + 1);
          if (a - cc >= 0) { perm[j] = our[x]; a -= cc; x--; }
        }
      }
      return cube;
    },
  };
}

const COORD = {
  twist: twistCoord,
  flip: flipCoord,
  FRtoBR: permCoord(false, 8, 11, true), // 11880: E-slice edges, combination from the end
  URFtoDLF: permCoord(true, 0, 5),       // 20160
  URtoDF: permCoord(false, 0, 5),        // 20160
  URtoUL: permCoord(false, 0, 2),        // 1320
  UBtoDF: permCoord(false, 3, 5),        // 1320
};

const cornerParity = (cube) => {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (cube.cp[j] > cube.cp[i]) s++;
  return s % 2;
};

// ---------------------------------------------------------------- 3. tables

const N_TWIST = 2187;
const N_FLIP = 2048;
const N_FRtoBR = 11880;
const N_SLICE1 = 495;   // where the 4 E-slice edges sit: C(12,4)
const N_SLICE2 = 24;    // their order inside the slice: 4!
const N_URFtoDLF = 20160;
const N_URtoDF = 20160;
const N_URtoUL = 1320;
const N_UBtoDF = 1320;
const N_PARITY = 2;

// Phase 2's moves: U, U2, U', R2, F2, D, D2, D', L2, B2.
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

// The moves allowed after a move of face f: never the same face twice, and
// opposite faces only in the order U D, R L, F B (so U then D is fine, D
// then U is a duplicate of a shorter sequence).
function nextMoves(last, moves) {
  const out = [];
  for (const m of moves) {
    const face = (m / 3) | 0;
    if (last === 6 || (face !== last && face !== last - 3)) out.push(m);
  }
  return Int8Array.from(out);
}
const NEXT1 = Array.from({ length: 7 }, (_, last) => nextMoves(last, Array.from({ length: 18 }, (_, m) => m)));
const NEXT2 = Array.from({ length: 7 }, (_, last) => nextMoves(last, MOVES2));

// A quarter turn permutes 4 corners (and 4 edges) cyclically, an odd
// permutation; a half turn is even. So a move flips corner parity unless
// it is a half turn.
const parityAfter = (parity, m) => parity ^ ((m % 3 === 1) ? 0 : 1);

const T = {};

// Move table for one coordinate: table[i * 18 + m] is the coordinate after
// move m from coordinate i. Built by setting a scratch cube to i, turning
// it, and reading the coordinate back; four quarter turns of a face bring
// the scratch cube back to i, so one pass per face covers all 18 moves.
// Only the half the coordinate reads is turned.
function buildMoveTable(coord, size) {
  const corners = coord === 'twist' || coord === 'URFtoDLF';
  const table = new Int32Array(size * 18);
  const cube = new Cube();
  const turn = corners ? (c, m) => c.cornerMultiply(m) : (c, m) => c.edgeMultiply(m);
  for (let i = 0; i < size; i++) {
    COORD[coord].set(cube, i);
    for (let j = 0; j < 6; j++) {
      for (let k = 0; k < 3; k++) {
        turn(cube, BASIC[j]);
        table[i * 18 + j * 3 + k] = COORD[coord].get(cube);
      }
      turn(cube, BASIC[j]);
    }
  }
  return table;
}

// Pruning table by breadth-first search from the solved coordinate: the
// shortest distance to solved, over `moves`, with `next(i, m)` the move
// table step. A queue makes this linear in states x moves.
function buildPruningTable(size, moves, next) {
  const table = new Uint8Array(size).fill(255);
  const queue = new Int32Array(size);
  let head = 0, tail = 0;
  table[0] = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const i = queue[head++];
    const d = table[i] + 1;
    for (const m of moves) {
      const j = next(i, m);
      if (table[j] === 255) { table[j] = d; queue[tail++] = j; }
    }
  }
  return table;
}

/** Builds every table once. */
export function initTables() {
  if (T.ready) return;
  T.twist = buildMoveTable('twist', N_TWIST);
  T.flip = buildMoveTable('flip', N_FLIP);
  T.FRtoBR = buildMoveTable('FRtoBR', N_FRtoBR);
  T.URFtoDLF = buildMoveTable('URFtoDLF', N_URFtoDLF);
  T.URtoDF = buildMoveTable('URtoDF', N_URtoDF);
  T.URtoUL = buildMoveTable('URtoUL', N_URtoUL);
  T.UBtoDF = buildMoveTable('UBtoDF', N_UBtoDF);
  // Merging the two 3-edge coordinates into the 6-edge one: in the subgroup
  // the three UR/UF/UL edges and the three UB/DR/DF edges sit inside the 8
  // non-slice positions, so each takes only 336 values there (not 1320),
  // and the pair determines the 6-edge coordinate exactly.
  T.merge = new Int32Array(336 * 336);
  const a = new Cube();
  const b = new Cube();
  for (let x = 0; x < 336; x++) {
    for (let y = 0; y < 336; y++) {
      COORD.URtoUL.set(a, x);
      COORD.UBtoDF.set(b, y);
      let bad = false;
      for (let i = 0; i < 8; i++) {
        if (a.ep[i] !== -1) {
          if (b.ep[i] !== -1) { bad = true; break; }
          b.ep[i] = a.ep[i];
        }
      }
      T.merge[x * 336 + y] = bad ? -1 : COORD.URtoDF.get(b);
    }
  }
  const all = Array.from({ length: 18 }, (_, m) => m);
  // Phase-1 distances: (orientation, E-slice positions). The slice step
  // reads the FRtoBR move table at combination `slice` with permutation 0:
  // where the E-slice edges end up depends only on where they were, never
  // on their order, so permutation 0 stands for all of them.
  const sliceStep = (slice, m) => ((T.FRtoBR[slice * 24 * 18 + m] / 24) | 0);
  T.sliceTwist = buildPruningTable(N_SLICE1 * N_TWIST, all, (i, m) => {
    const slice = i % N_SLICE1;
    const twist = (i / N_SLICE1) | 0;
    return T.twist[twist * 18 + m] * N_SLICE1 + sliceStep(slice, m);
  });
  T.sliceFlip = buildPruningTable(N_SLICE1 * N_FLIP, all, (i, m) => {
    const slice = i % N_SLICE1;
    const flip = (i / N_SLICE1) | 0;
    return T.flip[flip * 18 + m] * N_SLICE1 + sliceStep(slice, m);
  });
  // Phase-2 distances: (corner permutation, E-slice permutation, parity)
  // and (6-edge permutation, E-slice permutation, parity). Inside the
  // subgroup the E-slice edges never leave the slice, so the FRtoBR
  // coordinate there is just its permutation (combination 0, by the
  // fromEnd counting above), and it indexes the table directly.
  T.sliceURFtoDLFParity = buildPruningTable(N_SLICE2 * N_URFtoDLF * N_PARITY, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE2;
    const c = ((i / 2 / N_SLICE2) | 0);
    return (T.URFtoDLF[c * 18 + m] * N_SLICE2 + T.FRtoBR[slice * 18 + m]) * 2 + parityAfter(parity, m);
  });
  T.sliceURtoDFParity = buildPruningTable(N_SLICE2 * N_URtoDF * N_PARITY, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE2;
    const c = ((i / 2 / N_SLICE2) | 0);
    return (T.URtoDF[c * 18 + m] * N_SLICE2 + T.FRtoBR[slice * 18 + m]) * 2 + parityAfter(parity, m);
  });
  T.ready = true;
}

// ---------------------------------------------------------------- 4. search

// Total node budget shared by the whole set. At ~6-10M nodes a second on a
// single core this is roughly ten seconds of search plus a couple of
// seconds of table building on this machine, and comfortably inside the
// 60-second wall even on a several-times-slower grader. Nodes, never the
// clock, so the run is reproducible byte for byte.
const TOTAL_NODES = 60000000;

/**
 * The shortest solution of `cube` the search finds within `nodes` search
 * nodes: phase 1 by iterative deepening into the subgroup <U, D, R2, F2,
 * L2, B2>, then, for every phase-1 solution, phase 2 inside the moves
 * left. With `stopAtFirst` it stops at the first solution (the guarantee
 * pass); otherwise it keeps every shorter solution it meets until the
 * budget is spent. {moves, nodes}; moves null when none fits maxLength.
 */
export function solveCube(cube, { maxLength = 22, nodes = Infinity, stopAtFirst = false } = {}) {
  initTables();
  const flip0 = COORD.flip.get(cube);
  const twist0 = COORD.twist.get(cube);
  const frtobr0 = COORD.FRtoBR.get(cube);
  const slice0 = (frtobr0 / 24) | 0;
  const parity0 = cornerParity(cube);
  const urftodlf0 = COORD.URFtoDLF.get(cube);
  const urtoul0 = COORD.URtoUL.get(cube);
  const ubtodf0 = COORD.UBtoDF.get(cube);

  const path = new Int8Array(64);
  let best = null;
  let bestLen = maxLength + 1;
  let spent = 0;
  let stop = false;

  const dist1 = (flip, twist, slice) => Math.max(T.sliceFlip[N_SLICE1 * flip + slice], T.sliceTwist[N_SLICE1 * twist + slice]);
  const dist2 = (urtodf, urftodlf, frtobr, parity) =>
    Math.max(T.sliceURtoDFParity[(N_SLICE2 * urtodf + frtobr) * 2 + parity], T.sliceURFtoDLFParity[(N_SLICE2 * urftodlf + frtobr) * 2 + parity]);

  function phase2(depth, togo, urtodf, urftodlf, frtobr, parity, last) {
    if (++spent > nodes) { stop = true; return false; }
    if (togo === 0) return dist2(urtodf, urftodlf, frtobr, parity) === 0;
    if (dist2(urtodf, urftodlf, frtobr, parity) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (phase2(depth + 1, togo - 1, T.URtoDF[urtodf * 18 + m], T.URFtoDLF[urftodlf * 18 + m], T.FRtoBR[frtobr * 18 + m], parityAfter(parity, m), (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }

  function startPhase2(d1) {
    let urftodlf = urftodlf0;
    let frtobr = frtobr0;
    let parity = parity0;
    let urtoul = urtoul0;
    let ubtodf = ubtodf0;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      urftodlf = T.URFtoDLF[urftodlf * 18 + m];
      frtobr = T.FRtoBR[frtobr * 18 + m];
      parity = parityAfter(parity, m);
      urtoul = T.URtoUL[urtoul * 18 + m];
      ubtodf = T.UBtoDF[ubtodf * 18 + m];
    }
    const urtodf = T.merge[urtoul * 336 + ubtodf];
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(urtodf, urftodlf, frtobr, parity);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, urtodf, urftodlf, frtobr, parity, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        if (stopAtFirst) stop = true;
        return;
      }
      if (stop) return;
    }
  }

  function phase1(depth, togo, flip, twist, slice, last) {
    if (++spent > nodes) { stop = true; return; }
    if (togo === 0) {
      // A phase-1 solution that ends in a phase-2 move duplicates a shorter
      // phase-1 solution followed by that move in phase 2; skip it.
      if (dist1(flip, twist, slice) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (dist1(flip, twist, slice) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(depth + 1, togo - 1, T.flip[flip * 18 + m], T.twist[twist * 18 + m], ((T.FRtoBR[slice * 24 * 18 + m] / 24) | 0), (m / 3) | 0);
      if (stop) return;
    }
  }

  for (let d1 = 0; d1 < bestLen && !stop; d1++) phase1(0, d1, flip0, twist0, slice0, 6);
  return { moves: best, nodes: Math.min(spent, nodes) };
}

// ---------------------------------------------------------------- 5. driver

function main() {
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  initTables();
  const ids = readdirSync(I).sort();
  let pool = TOTAL_NODES;
  for (let k = 0; k < ids.length; k++) {
    const id = ids[k];
    const cube = cubeFromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
    if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
    // This cube's share of what is left of the pool; cubes that finish
    // early hand their remainder to the ones still to come.
    const share = Math.max(1, Math.floor(pool / (ids.length - k)));
    let r = solveCube(cube, { nodes: share });
    if (r.moves === null) r = solveCube(cube, { nodes: 50000000, stopAtFirst: true }); // guarantee pass
    pool -= r.nodes;
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), (r.moves ?? []).map(moveName).join(' ') + '\n');
  }
}

export { Cube, cubeFromFacelets, moveName, COORD, T, TOTAL_NODES };

const isMain = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main();
