// Rubik's Cube solver for make.fun's rubiks-cube-solver-01-run-20261129.
// Herbert Kociemba's two-phase algorithm, implemented here from scratch:
// a cubie model, coordinate move tables and pruning tables built at startup,
// and an iterative-deepening search that spends a fixed, deterministic node
// budget per cube (never the clock), so two runs write identical bytes.
//
// Usage: node main.ts — reads $MAKEFUN_INPUT_DIR (default /input) and writes
// $MAKEFUN_OUTPUT_DIR (default /output): <id>/solution.txt per instance.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cube model
// Faces U,R,F,D,L,B. Corners URF,UFL,ULB,UBR,DFR,DLF,DBL,DRB (0..7).
// Edges UR,UF,UL,UB,DR,DF,DL,DB,FR,FL,BL,BR (0..11).
const FACES = 'URFDLB';
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The six quarter-turns, as cubie permutations and orientation deltas.
// cp[to] / ep[to]: which cubie moves into position `to`; co/eo: orientation added there.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2],
    ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0],
    ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0],
    ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1],
    ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// Compose two turns (apply a, then b) into one turn object.
function composeTurn(a, b) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let t = 0; t < 8; t++) { cp[t] = a.cp[b.cp[t]]; co[t] = (a.co[b.cp[t]] + b.co[t]) % 3; }
  for (let t = 0; t < 12; t++) { ep[t] = a.ep[b.ep[t]]; eo[t] = (a.eo[b.ep[t]] + b.eo[t]) % 2; }
  return { cp, co, ep, eo };
}

// All 18 moves: move m = face*3 + power, power 0 = quarter, 1 = half, 2 = counter-quarter.
const MOVES = [];
for (let f = 0; f < 6; f++) {
  let acc = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
              ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
  for (let p = 0; p < 3; p++) { acc = composeTurn(acc, BASIC[f]); MOVES.push(acc); }
}
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// A cube: cp/co (8 corners), ep/eo (12 edges), as plain arrays.
function solvedCube() {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
           ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}
function applyMove(c, m) {
  const t = MOVES[m];
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let to = 0; to < 8; to++) { cp[to] = c.cp[t.cp[to]]; co[to] = (c.co[t.cp[to]] + t.co[to]) % 3; }
  for (let to = 0; to < 12; to++) { ep[to] = c.ep[t.ep[to]]; eo[to] = (c.eo[t.ep[to]] + t.eo[to]) % 2; }
  return { cp, co, ep, eo };
}

function toFacelets(c) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++)
    out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++)
    out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  return out.join('');
}

// Parse a 54-letter facelet string (Kociemba order U,R,F,D,L,B) into cubies, or null.
function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCube();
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
  if (toFacelets(c) !== s) return null;
  return c;
}

// ---------------------------------------------------------------- coordinates
// Factorials and binomial coefficients (n <= 12).
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320, 362880, 3628800, 39916800, 479001600];
function cnk(n, k) {
  if (k < 0 || k > n) return 0;
  if (k > n - k) k = n - k;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}
// Colex rank of a sorted position list p[0] < ... < p[k-1]: sum C(p[i], i+1).
function combRankOf(pos) {
  let r = 0;
  for (let i = 0; i < pos.length; i++) r += cnk(pos[i], i + 1);
  return r;
}
// Inverse: positions of k pieces among n, from a colex rank.
function combUnrank(rank, k, n) {
  const pos = new Array(k);
  for (let i = k - 1; i >= 0; i--) {
    let lo = i, hi = n - 1, best = i;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (cnk(mid, i + 1) <= rank) { best = mid; lo = mid + 1; } else hi = mid - 1;
    }
    pos[i] = best;
    rank -= cnk(best, i + 1);
  }
  return pos;
}
// Lehmer rank of `order` (a permutation of `sorted`), factorial number system.
function permRankOf(order, sorted) {
  const rem = sorted.slice();
  let r = 0;
  for (let i = 0; i < order.length; i++) {
    const idx = rem.indexOf(order[i]);
    r = r * (order.length - i) + idx;
    rem.splice(idx, 1);
  }
  return r;
}
// Inverse: the order of `sorted` with a Lehmer rank.
function permUnrank(rank, sorted) {
  const rem = sorted.slice();
  const out = [];
  for (let i = 0; i < sorted.length; i++) {
    const f = FACT[sorted.length - 1 - i];
    const idx = (rank / f) | 0;
    rank %= f;
    out.push(rem.splice(idx, 1)[0]);
  }
  return out;
}
// The pieces of `subset` in ascending position order, from a permutation array.
function scanOrder(perm, subset) {
  const set = new Set(subset);
  const out = [];
  for (let p = 0; p < perm.length; p++) if (set.has(perm[p])) out.push(perm[p]);
  return out;
}
// Positions holding the pieces of `subset`, ascending.
function scanPositions(perm, subset) {
  const set = new Set(subset);
  const out = [];
  for (let p = 0; p < perm.length; p++) if (set.has(perm[p])) out.push(p);
  return out;
}

const FR_EDGES = [8, 9, 10, 11];   // FR, FL, BL, BR (the slice edges)
const URF_CORNERS = [0, 1, 2, 3, 4, 5];
const UR_EDGES = [0, 1, 2, 3, 4, 5]; // UR, UF, UL, UB, DR, DF
const URUL_EDGES = [0, 1, 2];        // UR, UF, UL
const UBDF_EDGES = [3, 4, 5];        // UB, DR, DF

function getTwist(c) { let v = 0; for (let i = 0; i < 7; i++) v = 3 * v + c.co[i]; return v; }
function setTwist(c, v) {
  let parity = 0;
  for (let i = 6; i >= 0; i--) { c.co[i] = v % 3; parity += c.co[i]; v = (v / 3) | 0; }
  c.co[7] = (3 - (parity % 3)) % 3;
}
function getFlip(c) { let v = 0; for (let i = 0; i < 11; i++) v = 2 * v + c.eo[i]; return v; }
function setFlip(c, v) {
  let parity = 0;
  for (let i = 10; i >= 0; i--) { c.eo[i] = v % 2; parity += c.eo[i]; v = (v / 2) | 0; }
  c.eo[11] = parity % 2;
}
// FRtoBR: index = comb*24 + perm, comb ranked so 0 means the slice edges sit
// in the slice positions (their colex rank is then maximal, 494).
function getFRtoBR(c) {
  const comb = 494 - combRankOf(scanPositions(c.ep, FR_EDGES));
  return comb * 24 + permRankOf(scanOrder(c.ep, FR_EDGES), FR_EDGES);
}
function setFRtoBR(c, v) {
  const comb = (v / 24) | 0, perm = v % 24;
  const pos = combUnrank(494 - comb, 4, 12);
  const order = permUnrank(perm, FR_EDGES);
  for (let p = 0; p < 12; p++) c.ep[p] = -1;
  for (let i = 0; i < 4; i++) c.ep[pos[i]] = order[i];
}
function getURFtoDLF(c) {
  return combRankOf(scanPositions(c.cp, URF_CORNERS)) * 720 + permRankOf(scanOrder(c.cp, URF_CORNERS), URF_CORNERS);
}
function setURFtoDLF(c, v) {
  const comb = (v / 720) | 0, perm = v % 720;
  const pos = combUnrank(comb, 6, 8);
  const order = permUnrank(perm, URF_CORNERS);
  for (let p = 0; p < 8; p++) c.cp[p] = -1;
  for (let i = 0; i < 6; i++) c.cp[pos[i]] = order[i];
}
function getURtoDF(c) {
  return combRankOf(scanPositions(c.ep, UR_EDGES)) * 720 + permRankOf(scanOrder(c.ep, UR_EDGES), UR_EDGES);
}
function setURtoDF(c, v) {
  const comb = (v / 720) | 0, perm = v % 720;
  const pos = combUnrank(comb, 6, 12);
  const order = permUnrank(perm, UR_EDGES);
  for (let p = 0; p < 12; p++) c.ep[p] = -1;
  for (let i = 0; i < 6; i++) c.ep[pos[i]] = order[i];
}
function getURtoUL(c) {
  return combRankOf(scanPositions(c.ep, URUL_EDGES)) * 6 + permRankOf(scanOrder(c.ep, URUL_EDGES), URUL_EDGES);
}
function setURtoUL(c, v) {
  const comb = (v / 6) | 0, perm = v % 6;
  const pos = combUnrank(comb, 3, 12);
  const order = permUnrank(perm, URUL_EDGES);
  for (let p = 0; p < 12; p++) c.ep[p] = -1;
  for (let i = 0; i < 3; i++) c.ep[pos[i]] = order[i];
}
function getUBtoDF(c) {
  return combRankOf(scanPositions(c.ep, UBDF_EDGES)) * 6 + permRankOf(scanOrder(c.ep, UBDF_EDGES), UBDF_EDGES);
}
function setUBtoDF(c, v) {
  const comb = (v / 6) | 0, perm = v % 6;
  const pos = combUnrank(comb, 3, 12);
  const order = permUnrank(perm, UBDF_EDGES);
  for (let p = 0; p < 12; p++) c.ep[p] = -1;
  for (let i = 0; i < 3; i++) c.ep[pos[i]] = order[i];
}
function cornerParity(c) {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (c.cp[j] > c.cp[i]) s++;
  return s % 2;
}

const GET = { twist: getTwist, flip: getFlip, FRtoBR: getFRtoBR, URFtoDLF: getURFtoDLF,
              URtoDF: getURtoDF, URtoUL: getURtoUL, UBtoDF: getUBtoDF };
const SET = { twist: setTwist, flip: setFlip, FRtoBR: setFRtoBR, URFtoDLF: setURFtoDLF,
              URtoDF: setURtoDF, URtoUL: setURtoUL, UBtoDF: setUBtoDF };

// ---------------------------------------------------------------- tables
const N_TWIST = 2187, N_FLIP = 2048, N_FR = 11880;
const N_URF = 20160, N_URDF = 20160, N_URUL = 1320, N_UBDF = 1320;
const N_SLICE = 495, N_SLICE2 = 24;

function buildMoveTable(kind, size) {
  const table = new Int32Array(size * 18);
  for (let i = 0; i < size; i++) {
    const c = solvedCube();
    SET[kind](c, i);
    for (let m = 0; m < 18; m++) table[i * 18 + m] = GET[kind](applyMove(c, m));
  }
  return table;
}

// Merge (URtoUL, UBtoDF) -> URtoDF, valid only inside the phase-2 subgroup
// (both edge triples among the 8 U/D positions, disjoint); -1 otherwise.
function buildMerge() {
  const merge = new Int32Array(336 * 336).fill(-1);
  for (let x = 0; x < 336; x++) {
    for (let y = 0; y < 336; y++) {
      const c = solvedCube();
      for (let p = 0; p < 12; p++) c.ep[p] = -1;
      const px = combUnrank((x / 6) | 0, 3, 12), ox = permUnrank(x % 6, URUL_EDGES);
      const py = combUnrank((y / 6) | 0, 3, 12), oy = permUnrank(y % 6, UBDF_EDGES);
      let ok = true;
      for (let i = 0; i < 3; i++) { if (c.ep[px[i]] !== -1) ok = false; c.ep[px[i]] = ox[i]; }
      for (let i = 0; i < 3; i++) { if (c.ep[py[i]] !== -1) ok = false; c.ep[py[i]] = oy[i]; }
      if (ok) merge[x * 336 + y] = getURtoDF(c);
    }
  }
  return merge;
}

// Breadth-first pruning table: table[i] = moves to reach 0 from i.
function buildPruning(size, moves, next) {
  const table = new Uint8Array(size).fill(255);
  table[0] = 0;
  const queue = [0];
  for (let head = 0; head < queue.length; head++) {
    const i = queue[head];
    const d = table[i] + 1;
    for (const m of moves) {
      const j = next(i, m);
      if (table[j] === 255) { table[j] = d; queue.push(j); }
    }
  }
  return table;
}

const ALL18 = Array.from({ length: 18 }, (_, m) => m);
/** Phase 2's moves: U, U2, U', R2, F2, D, D2, D', L2, B2. */
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;
// Quarter turns flip corner parity; half turns do not.
const PARITY_MOVE = [1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1];

// Moves allowed after a move of face f (no face twice running; opposite faces
// only in the order U D, R L, F B). last = 6 means no previous move.
function nextMoves(moves, last) {
  const out = [];
  for (const m of moves) {
    const face = (m / 3) | 0;
    if (last === 6 || (face !== last && face !== last - 3)) out.push(m);
  }
  return out;
}
const NEXT1 = Array.from({ length: 7 }, (_, last) => nextMoves(ALL18, last));
const NEXT2 = Array.from({ length: 7 }, (_, last) => nextMoves(MOVES2, last));

let T = null;
function initTables() {
  if (T) return T;
  const twist = buildMoveTable('twist', N_TWIST);
  const flip = buildMoveTable('flip', N_FLIP);
  const frtobr = buildMoveTable('FRtoBR', N_FR);
  const urftodlf = buildMoveTable('URFtoDLF', N_URF);
  const urtodf = buildMoveTable('URtoDF', N_URDF);
  const urtoul = buildMoveTable('URtoUL', N_URUL);
  const ubtodf = buildMoveTable('UBtoDF', N_UBDF);
  const merge = buildMerge();
  const sliceFlip = buildPruning(N_SLICE * N_FLIP, ALL18, (i, m) => {
    const slice = i % N_SLICE, fl = (i / N_SLICE) | 0;
    return flip[fl * 18 + m] * N_SLICE + ((frtobr[(slice * 24) * 18 + m] / 24) | 0);
  });
  const sliceTwist = buildPruning(N_SLICE * N_TWIST, ALL18, (i, m) => {
    const slice = i % N_SLICE, tw = (i / N_SLICE) | 0;
    return twist[tw * 18 + m] * N_SLICE + ((frtobr[(slice * 24) * 18 + m] / 24) | 0);
  });
  const sliceURFtoDLFParity = buildPruning(N_SLICE2 * N_URF * 2, MOVES2, (i, m) => {
    const parity = i % 2, slice = ((i / 2) | 0) % N_SLICE2, c = (i / 2 / N_SLICE2) | 0;
    return (urftodlf[c * 18 + m] * N_SLICE2 + frtobr[slice * 18 + m]) * 2 + (parity ^ PARITY_MOVE[m]);
  });
  const sliceURtoDFParity = buildPruning(N_SLICE2 * N_URDF * 2, MOVES2, (i, m) => {
    const parity = i % 2, slice = ((i / 2) | 0) % N_SLICE2, c = (i / 2 / N_SLICE2) | 0;
    return (urtodf[c * 18 + m] * N_SLICE2 + frtobr[slice * 18 + m]) * 2 + (parity ^ PARITY_MOVE[m]);
  });
  T = { twist, flip, frtobr, urftodlf, urtodf, urtoul, ubtodf, merge,
        sliceFlip, sliceTwist, sliceURFtoDLFParity, sliceURtoDFParity };
  return T;
}

// ---------------------------------------------------------------- the search
// Iterative-deepening two-phase search. `spent` counts search nodes against a
// fixed per-cube budget, so the run is deterministic: the same budget always
// yields the same moves, on any machine, at any speed.
const path = new Int8Array(64);
let spent = 0;
let nodeBudget = 0;
let stopAll = false;   // node budget spent: end the whole search
let stopLevel = false; // phase-1 cap for this depth: unwind to the next depth
let bestMoves = null;
let bestLen = 0;
// Cap on phase-1 solutions tried per depth, so one depth cannot eat the budget.
let p1Tried = 0;
let p1Cap = 400;

function dist1(flip, twist, slice) {
  const a = T.sliceFlip[flip * N_SLICE + slice];
  const b = T.sliceTwist[twist * N_SLICE + slice];
  return a > b ? a : b;
}
function dist2(urtodf, urftodlf, frtobr, parity) {
  const a = T.sliceURtoDFParity[(urtodf * N_SLICE2 + frtobr) * 2 + parity];
  const b = T.sliceURFtoDLFParity[(urftodlf * N_SLICE2 + frtobr) * 2 + parity];
  return a > b ? a : b;
}

function phase2(depth, togo, urtodf, urftodlf, frtobr, parity, last) {
  if (++spent > nodeBudget) { stopAll = true; return false; }
  const d = dist2(urtodf, urftodlf, frtobr, parity);
  if (togo === 0) return d === 0;
  if (d > togo) return false;
  const next = NEXT2[last];
  for (let k = 0; k < next.length; k++) {
    const m = next[k];
    path[depth] = m;
    if (phase2(depth + 1, togo - 1,
               T.urtodf[urtodf * 18 + m], T.urftodlf[urftodlf * 18 + m],
               T.frtobr[frtobr * 18 + m], parity ^ PARITY_MOVE[m], (m / 3) | 0)) return true;
    if (stopAll || stopLevel) return false;
  }
  return false;
}

function startPhase2(d1, urftodlf0, frtobr0, parity0, urtoul0, ubtodf0) {
  if (++p1Tried > p1Cap) { stopLevel = true; return; }
  let urftodlf = urftodlf0, frtobr = frtobr0, parity = parity0;
  let urtoul = urtoul0, ubtodf = ubtodf0;
  for (let i = 0; i < d1; i++) {
    const m = path[i];
    urftodlf = T.urftodlf[urftodlf * 18 + m];
    frtobr = T.frtobr[frtobr * 18 + m];
    parity ^= PARITY_MOVE[m];
    urtoul = T.urtoul[urtoul * 18 + m];
    ubtodf = T.ubtodf[ubtodf * 18 + m];
  }
  const urtodf = T.merge[urtoul * 336 + ubtodf];
  if (urtodf < 0) return;
  const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
  const d2min = dist2(urtodf, urftodlf, frtobr, parity);
  for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
    if (phase2(d1, d2, urtodf, urftodlf, frtobr, parity, last)) {
      bestMoves = Array.from(path.subarray(0, d1 + d2));
      bestLen = d1 + d2;
      return;
    }
    if (stopAll || stopLevel) return;
  }
}

function phase1(depth, togo, flip, twist, slice, last, p1) {
  if (++spent > nodeBudget) { stopAll = true; return; }
  if (togo === 0) {
    if (dist1(flip, twist, slice) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]]))
      startPhase2(depth, p1.urftodlf, p1.frtobr, p1.parity, p1.urtoul, p1.ubtodf);
    return;
  }
  if (dist1(flip, twist, slice) > togo) return;
  const next = NEXT1[last];
  for (let k = 0; k < next.length; k++) {
    const m = next[k];
    path[depth] = m;
    phase1(depth + 1, togo - 1,
           T.flip[flip * 18 + m], T.twist[twist * 18 + m],
           (T.frtobr[(slice * 24) * 18 + m] / 24) | 0, (m / 3) | 0, p1);
    if (stopAll || stopLevel) return;
  }
}

// Shortest solution found within `budget` nodes (maxLength 22), or null.
function solve(cube, budget) {
  const p1 = {
    flip: getFlip(cube), twist: getTwist(cube),
    frtobr: getFRtoBR(cube), urftodlf: getURFtoDLF(cube),
    parity: cornerParity(cube), urtoul: getURtoUL(cube), ubtodf: getUBtoDF(cube),
  };
  const slice0 = (p1.frtobr / 24) | 0;
  spent = 0; nodeBudget = budget; stopAll = false; stopLevel = false;
  bestMoves = null; bestLen = 23;
  for (let d1 = 0; d1 < bestLen && !stopAll; d1++) {
    p1Tried = 0; stopLevel = false;
    phase1(0, d1, p1.flip, p1.twist, slice0, 6, p1);
  }
  return { moves: bestMoves, nodes: spent };
}

// ---------------------------------------------------------------- driver
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const NODE_BUDGET = parseInt(process.env.NODE_BUDGET ?? '50000000', 10);
const P1_CAP = parseInt(process.env.P1_CAP ?? '20000', 10);
p1Cap = P1_CAP;

initTables();
for (const id of readdirSync(I).sort()) {
  const cube = fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  const { moves } = solve(cube, NODE_BUDGET);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), (moves ?? []).map(moveName).join(' ') + '\n');
}
