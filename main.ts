// Rubik's Cube solver for the make.fun bounty "Build the best Rubik's Cube solver, 6 December 2026".
//
// A two-phase solver (Kociemba's algorithm) written for this entry, tuned for the one thing the
// checker pays for: short solutions. The house baseline stops at the first solution of at most 22
// moves; this solver first finds such a solution, then branch-and-bounds downward — repeatedly
// searching for a strictly shorter solution under a fixed node budget. It searches six views of
// each cube (three choices of slice axis, times the cube and its inverse), prunes phase 1 with a
// joint twist/flip orientation table on top of the usual slice pair-tables, and verifies every
// candidate by replay before accepting it. All budgets are counted in nodes, never in wall-clock
// time, and nothing in the program reads the clock, so two executions on the same set write
// byte-identical outputs.
//
// Reads /input/<id>/cube.txt (MAKEFUN_INPUT_DIR overrides), writes /output/<id>/solution.txt
// (MAKEFUN_OUTPUT_DIR overrides). Node 22, standard library only.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------------------
// Cubie model. Corners URF UFL ULB UBR DFR DLF DBL DRB (0..7), edges UR UF UL UB DR DF DL DB
// FR FL BL BR (0..11) — the same cubie numbering the kit's cube uses. A cube is {cp, co, ep, eo}:
// cp[i] is the corner cubie sitting at corner position i, co its twist, likewise for edges.
// Moves are 0..17: move = face * 3 + kind, faces U R F D L B = 0..5, kind 0 = quarter turn
// clockwise, 1 = half turn, 2 = quarter turn counter-clockwise.
// ---------------------------------------------------------------------------

const FACE_NAME = 'URFDLB';
const MOVE_SUFFIX = ['', '2', "'"];

const BASIC = [
  // U
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // R
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // F
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  // D
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // L
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // B
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

function identityCube() {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

/** a followed by b: result[to] = a[b.cp[to]] with orientations added, the kit's multiply. */
function multiply(a, b) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let to = 0; to < 8; to++) {
    const from = b.cp[to];
    cp[to] = a.cp[from];
    co[to] = (a.co[from] + b.co[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    const from = b.ep[to];
    ep[to] = a.ep[from];
    eo[to] = (a.eo[from] + b.eo[to]) % 2;
  }
  return { cp, co, ep, eo };
}

/** The 18 move cubes: BASIC[face] applied kind+1 times. */
const MOVE_CUBE = [];
for (let face = 0; face < 6; face++) {
  let c = BASIC[face];
  MOVE_CUBE.push(c);
  c = multiply(c, BASIC[face]);
  MOVE_CUBE.push(c);
  c = multiply(c, BASIC[face]);
  MOVE_CUBE.push(c);
}

function inverseCube(x) {
  const invCp = new Array(8), invEp = new Array(12);
  for (let i = 0; i < 8; i++) invCp[x.cp[i]] = i;
  for (let i = 0; i < 12; i++) invEp[x.ep[i]] = i;
  const co = new Array(8), eo = new Array(12);
  for (let i = 0; i < 8; i++) co[i] = (3 - x.co[invCp[i]]) % 3;
  for (let i = 0; i < 12; i++) eo[i] = x.eo[invEp[i]];
  return { cp: invCp, co, ep: invEp, eo };
}

function isSolved(x) {
  for (let i = 0; i < 8; i++) if (x.cp[i] !== i || x.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (x.ep[i] !== i || x.eo[i] !== 0) return false;
  return true;
}

// Facelet string -> cubie cube (Kociemba's facelet order: U1..U9, R1..R9, F1.., D, L, B).
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function fromFacelets(s) {
  if (typeof s !== 'string' || s.length !== 54) return null;
  const count = { U: 0, R: 0, F: 0, D: 0, L: 0, B: 0 };
  for (const ch of s) {
    if (!(ch in count)) return null;
    count[ch]++;
  }
  for (const k in count) if (count[k] !== 9) return null;
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    let j = 0;
    while (j < 3 && s[CORNER_FACELET[i][j]] !== 'U' && s[CORNER_FACELET[i][j]] !== 'D') j++;
    if (j === 3) return null;
    co[i] = j;
    const name = s[CORNER_FACELET[i][j]] + s[CORNER_FACELET[i][(j + 1) % 3]] + s[CORNER_FACELET[i][(j + 2) % 3]];
    cp[i] = CORNER_COLOR.indexOf(name);
    if (cp[i] < 0) return null;
  }
  for (let i = 0; i < 12; i++) {
    ep[i] = -1;
    for (let j = 0; j < 12; j++) {
      if (EDGE_COLOR[j][0] === s[EDGE_FACELET[i][0]] && EDGE_COLOR[j][1] === s[EDGE_FACELET[i][1]]) { ep[i] = j; eo[i] = 0; break; }
      if (EDGE_COLOR[j][0] === s[EDGE_FACELET[i][1]] && EDGE_COLOR[j][1] === s[EDGE_FACELET[i][0]]) { ep[i] = j; eo[i] = 1; break; }
    }
    if (ep[i] < 0) return null;
  }
  // Parity must agree between corners and edges, and orientations must sum legally.
  let sum = 0;
  for (let i = 0; i < 8; i++) sum += co[i];
  if (sum % 3 !== 0) return null;
  sum = 0;
  for (let i = 0; i < 12; i++) sum += eo[i];
  if (sum % 2 !== 0) return null;
  const permParity = (p) => {
    let inv = 0;
    for (let i = 0; i < p.length; i++) for (let j = i + 1; j < p.length; j++) if (p[j] < p[i]) inv++;
    return inv % 2;
  };
  if (permParity(cp) !== permParity(ep)) return null;
  return { cp, co, ep, eo };
}

// ---------------------------------------------------------------------------
// Coordinates. Phase 1: twist (corner orientation, 2187), flip (edge orientation, 2048),
// slice (positions of the four slice edges, 495; the solved arrangement is 494).
// Phase 2 (inside the subgroup generated by U, D, R2, L2, F2, B2): corner permutation (40320),
// U/D-edge permutation (40320), slice-edge permutation (24).
// ---------------------------------------------------------------------------

const SLICE_GOAL = 494;
const BINOM = [];
for (let n = 0; n <= 12; n++) {
  BINOM.push([]);
  for (let k = 0; k <= 4; k++) {
    BINOM[n].push(k === 0 ? 1 : n === 0 ? 0 : BINOM[n - 1][k - 1] + BINOM[n - 1][k]);
  }
}
const binom = (n, k) => (n < k || k < 0 ? 0 : BINOM[n][k]);

function twistCoord(co) {
  let v = 0;
  for (let i = 0; i < 7; i++) v = v * 3 + co[i];
  return v;
}
function twistDecode(v) {
  const co = new Array(8);
  let sum = 0;
  for (let i = 6; i >= 0; i--) { co[i] = v % 3; v = (v / 3) | 0; sum += co[i]; }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}
function flipCoord(eo) {
  let v = 0;
  for (let i = 0; i < 11; i++) v = v * 2 + eo[i];
  return v;
}
function flipDecode(v) {
  const eo = new Array(12);
  let sum = 0;
  for (let i = 10; i >= 0; i--) { eo[i] = v % 2; v = (v / 2) | 0; sum += eo[i]; }
  eo[11] = sum % 2;
  return eo;
}
function sliceCoord(ep) {
  let v = 0, j = 0;
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) { v += binom(i, ++j); }
  return v;
}
function sliceDecode(v) {
  const pos = [0, 0, 0, 0];
  let hi = 11;
  for (let j = 3; j >= 0; j--) {
    let p = hi;
    while (binom(p, j + 1) > v) p--;
    pos[j] = p;
    v -= binom(p, j + 1);
    hi = p - 1;
  }
  const ep = new Array(12);
  const inSlice = new Set(pos);
  let nextSlice = 8, nextOther = 0;
  for (let i = 0; i < 12; i++) ep[i] = inSlice.has(i) ? nextSlice++ : nextOther++;
  return ep;
}
function permEncode(p, n) {
  let v = 0;
  for (let i = 0; i < n; i++) {
    let d = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) d++;
    v = v * (n - i) + d;
  }
  return v;
}
function permDecode(v, n) {
  const digits = new Array(n);
  for (let i = n - 1; i >= 0; i--) { digits[i] = v % (n - i); v = (v / (n - i)) | 0; }
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const p = new Array(n);
  for (let i = 0; i < n; i++) p[i] = avail.splice(digits[i], 1)[0];
  return p;
}

// ---------------------------------------------------------------------------
// Tables, all computed at startup: move tables per coordinate, then BFS pruning tables.
// ---------------------------------------------------------------------------

const G1_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16]; // U U2 U' D D2 D' R2 L2 F2 B2
const G1_FACE = [0, 0, 0, 3, 3, 3, 1, 4, 2, 5];

let twistMove, flipMove, sliceMove, cornMove, edgeMove, slicePermMove;
let pruneTwistSlice, pruneFlipSlice, pruneCornSlice, pruneEdgeSlice, pruneOrient;

function buildMoveTables() {
  const id = identityCube();
  twistMove = new Uint16Array(2187 * 18);
  for (let v = 0; v < 2187; v++) {
    const cube = { cp: id.cp, co: twistDecode(v), ep: id.ep, eo: id.eo };
    for (let m = 0; m < 18; m++) twistMove[v * 18 + m] = twistCoord(multiply(cube, MOVE_CUBE[m]).co);
  }
  flipMove = new Uint16Array(2048 * 18);
  for (let v = 0; v < 2048; v++) {
    const cube = { cp: id.cp, co: id.co, ep: id.ep, eo: flipDecode(v) };
    for (let m = 0; m < 18; m++) flipMove[v * 18 + m] = flipCoord(multiply(cube, MOVE_CUBE[m]).eo);
  }
  sliceMove = new Uint16Array(495 * 18);
  for (let v = 0; v < 495; v++) {
    const cube = { cp: id.cp, co: id.co, ep: sliceDecode(v), eo: id.eo };
    for (let m = 0; m < 18; m++) sliceMove[v * 18 + m] = sliceCoord(multiply(cube, MOVE_CUBE[m]).ep);
  }
  cornMove = new Uint16Array(40320 * 10);
  edgeMove = new Uint16Array(40320 * 10);
  for (let v = 0; v < 40320; v++) {
    const p = permDecode(v, 8);
    const cCube = { cp: p, co: id.co, ep: id.ep, eo: id.eo };
    const eCube = { cp: id.cp, co: id.co, ep: [...p, 8, 9, 10, 11], eo: id.eo };
    for (let k = 0; k < 10; k++) {
      cornMove[v * 10 + k] = permEncode(multiply(cCube, MOVE_CUBE[G1_MOVES[k]]).cp, 8);
      edgeMove[v * 10 + k] = permEncode(multiply(eCube, MOVE_CUBE[G1_MOVES[k]]).ep.slice(0, 8), 8);
    }
  }
  slicePermMove = new Uint16Array(24 * 10);
  for (let v = 0; v < 24; v++) {
    const p = permDecode(v, 4);
    const cube = { cp: id.cp, co: id.co, ep: [0, 1, 2, 3, 4, 5, 6, 7, p[0] + 8, p[1] + 8, p[2] + 8, p[3] + 8], eo: id.eo };
    for (let k = 0; k < 10; k++) {
      const ep = multiply(cube, MOVE_CUBE[G1_MOVES[k]]).ep;
      slicePermMove[v * 10 + k] = permEncode([ep[8] - 8, ep[9] - 8, ep[10] - 8, ep[11] - 8], 4);
    }
  }
}

/** BFS distances over pairs (coordA x coordB) under the given move tables. */
function buildPruning(sizeA, sizeB, moveA, moveB, movesPerState, startA, startB) {
  const table = new Uint8Array(sizeA * sizeB).fill(255);
  const queue = new Int32Array(sizeA * sizeB);
  let head = 0, tail = 0;
  const start = startA * sizeB + startB;
  table[start] = 0;
  queue[tail++] = start;
  while (head < tail) {
    const cur = queue[head++];
    const a = (cur / sizeB) | 0, b = cur % sizeB;
    const dist = table[cur] + 1;
    for (let m = 0; m < movesPerState; m++) {
      const next = moveA[a * movesPerState + m] * sizeB + moveB[b * movesPerState + m];
      if (table[next] === 255) {
        table[next] = dist;
        queue[tail++] = next;
      }
    }
  }
  return table;
}

function initTables() {
  buildMoveTables();
  pruneTwistSlice = buildPruning(2187, 495, twistMove, sliceMove, 18, 0, SLICE_GOAL);
  pruneFlipSlice = buildPruning(2048, 495, flipMove, sliceMove, 18, 0, SLICE_GOAL);
  pruneCornSlice = buildPruning(40320, 24, cornMove, slicePermMove, 10, 0, 0);
  pruneEdgeSlice = buildPruning(40320, 24, edgeMove, slicePermMove, 10, 0, 0);
  // Joint orientation distances (twist x flip): orientations evolve independently of the
  // permutations, so this exact relaxation is admissible for phase 1 and captures the
  // twist/flip interaction that the two slice pair-tables cannot see.
  pruneOrient = buildPruning(2187, 2048, twistMove, flipMove, 18, 0, 0);
}

// ---------------------------------------------------------------------------
// Search. IDA* in both phases; budgets counted in expanded nodes.
// ---------------------------------------------------------------------------

const MAX_DEPTH = 24; // stacks sized for the deepest search we ever run
const cpStack = [], epStack = [];
for (let i = 0; i <= MAX_DEPTH; i++) { cpStack.push(new Int8Array(8)); epStack.push(new Int8Array(12)); }
const solMoves = new Int8Array(64); // phase-1 moves then phase-2 moves of the current attempt
let solLength = -1; // set when a search succeeds
let nodes = 0;
let nodeBudget = Infinity;

function phase2Rec(corn, edge, slicePerm, depth, lastFace, idx) {
  if (corn === 0 && edge === 0 && slicePerm === 0) { solLength = idx; return true; }
  if (depth === 0) return false;
  nodes++;
  if (nodes > nodeBudget) return false;
  const h = Math.max(pruneCornSlice[corn * 24 + slicePerm], pruneEdgeSlice[edge * 24 + slicePerm]);
  if (h > depth) return false;
  for (let k = 0; k < 10; k++) {
    const face = G1_FACE[k];
    if (face === lastFace) continue;
    if (lastFace >= 0 && face === (lastFace + 3) % 6 && face < lastFace) continue;
    solMoves[idx] = G1_MOVES[k];
    if (phase2Rec(cornMove[corn * 10 + k], edgeMove[edge * 10 + k], slicePermMove[slicePerm * 10 + k], depth - 1, face, idx + 1)) return true;
    if (nodes > nodeBudget) return false;
  }
  return false;
}

/**
 * Phase-1 DFS bounded by maxDepth1 (IDA* over that bound, driven by searchCapped). At EVERY
 * node that lies in the subgroup it first tries to finish with phase 2 inside the total cap —
 * a longer phase-1 prefix can land on a friendlier endpoint, so arrivals at every depth count,
 * not just at exactly maxDepth1. Move order is canonical: never the same face twice in a row,
 * and opposite faces only in increasing face order (any solution has an equal-length canonical
 * form, so nothing is lost).
 */
function phase1Rec(twist, flip, slice, depth, lastFace, maxDepth1, cap) {
  if (twist === 0 && flip === 0 && slice === SLICE_GOAL) {
    // In the subgroup: read the phase-2 coordinates off the tracked cubie and try to finish.
    const cp = cpStack[depth], ep = epStack[depth];
    const corn = permEncode(cp, 8);
    const edge = permEncode(ep.subarray(0, 8), 8);
    const sp = permEncode([ep[8] - 8, ep[9] - 8, ep[10] - 8, ep[11] - 8], 4);
    if (phase2Rec(corn, edge, sp, cap - depth, depth > 0 ? ((solMoves[depth - 1] / 3) | 0) : -1, depth)) return true;
    if (nodes > nodeBudget) return false;
  }
  if (depth === maxDepth1) return false;
  nodes++;
  if (nodes > nodeBudget) return false;
  const h = Math.max(pruneTwistSlice[twist * 495 + slice], pruneFlipSlice[flip * 495 + slice], pruneOrient[twist * 2048 + flip]);
  if (h > maxDepth1 - depth) return false;
  const cp = cpStack[depth], ep = epStack[depth];
  const ncp = cpStack[depth + 1], nep = epStack[depth + 1];
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === lastFace) continue;
    if (lastFace >= 0 && face === (lastFace + 3) % 6 && face < lastFace) continue;
    const mc = MOVE_CUBE[m];
    for (let to = 0; to < 8; to++) ncp[to] = cp[mc.cp[to]];
    for (let to = 0; to < 12; to++) nep[to] = ep[mc.ep[to]];
    solMoves[depth] = m;
    if (phase1Rec(twistMove[twist * 18 + m], flipMove[flip * 18 + m], sliceMove[slice * 18 + m], depth + 1, face, maxDepth1, cap)) return true;
    if (nodes > nodeBudget) return false;
  }
  return false;
}

/**
 * Search one view of a cube for a solution of total length at most cap: IDA* over the phase-1
 * depth bound, phase 2 attempted at every subgroup arrival. Returns the moves, or null when no
 * solution within cap was found within the budgets in force.
 * The caller sets nodeBudget as the hard limit for the call. On top of that, each phase-1 depth
 * level may be given its own slice (levelBudget): exhausting one level's slice moves on to the
 * next level instead of sinking the whole call into a single split's proof — under a budget,
 * spreading across splits finds more solutions than completing any one proof.
 */
function searchCapped(cube, coords, cap, levelBudget = Infinity) {
  cpStack[0].set(cube.cp);
  epStack[0].set(cube.ep);
  const hardLimit = nodeBudget;
  const lb1 = Math.max(pruneTwistSlice[coords.twist * 495 + coords.slice], pruneFlipSlice[coords.flip * 495 + coords.slice], pruneOrient[coords.twist * 2048 + coords.flip]);
  for (let d1 = lb1; d1 <= cap; d1++) {
    nodeBudget = Math.min(hardLimit, nodes + levelBudget);
    solLength = -1;
    if (phase1Rec(coords.twist, coords.flip, coords.slice, 0, -1, d1, cap)) {
      nodeBudget = hardLimit;
      return Array.from(solMoves.subarray(0, solLength));
    }
    if (nodes >= hardLimit) { nodeBudget = hardLimit; return null; }
  }
  nodeBudget = hardLimit;
  return null;
}

function coordsOf(cube) {
  return {
    twist: twistCoord(cube.co),
    flip: flipCoord(cube.eo),
    slice: sliceCoord(cube.ep),
  };
}

// ---------------------------------------------------------------------------
// Whole-cube rotations. Two-phase search commits to one axis as the "slice" axis (here the
// U-D axis). Solving the same cube with a different axis in that role reaches a different
// family of two-phase solutions whose best length differs per cube, so we search all three
// axes. A rotation is applied to the facelet string; solution moves are translated back
// through the induced face permutation. Every candidate is verified by replay before it is
// accepted, so a translation mistake could only ever cost time, never correctness.
// ---------------------------------------------------------------------------

const FACE_AXIS = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]]; // U R F D L B

/** (position, normal) of all 54 facelets, derived from the cubie facelet tables above. */
function faceletGeometry() {
  const pos = new Array(54), nor = new Array(54);
  const axisOf = (ch) => FACE_AXIS[FACE_NAME.indexOf(ch)];
  const coordOf = (name) => {
    const v = [0, 0, 0];
    for (const ch of name) { const a = axisOf(ch); v[0] += a[0]; v[1] += a[1]; v[2] += a[2]; }
    return v;
  };
  for (let i = 0; i < 8; i++) {
    const p = coordOf(CORNER_COLOR[i]);
    for (let j = 0; j < 3; j++) { const fi = CORNER_FACELET[i][j]; pos[fi] = p; nor[fi] = axisOf(CORNER_COLOR[i][j]); }
  }
  for (let i = 0; i < 12; i++) {
    const p = coordOf(EDGE_COLOR[i]);
    for (let j = 0; j < 2; j++) { const fi = EDGE_FACELET[i][j]; pos[fi] = p; nor[fi] = axisOf(EDGE_COLOR[i][j]); }
  }
  for (let f = 0; f < 6; f++) { const fi = f * 9 + 4; pos[fi] = FACE_AXIS[f]; nor[fi] = FACE_AXIS[f]; }
  return { pos, nor };
}

function matApply(M, v) {
  return [
    M[0][0] * v[0] + M[0][1] * v[1] + M[0][2] * v[2],
    M[1][0] * v[0] + M[1][1] * v[1] + M[1][2] * v[2],
    M[2][0] * v[0] + M[2][1] * v[1] + M[2][2] * v[2],
  ];
}

/** Build {perm, mapBackMove} for a rotation matrix: perm re-labels a facelet string into the
 *  rotated frame; mapBackMove translates a move index in the rotated frame back. */
function buildRotation(M) {
  const { pos, nor } = faceletGeometry();
  const slot = new Map();
  for (let i = 0; i < 54; i++) slot.set(pos[i].join(',') + '|' + nor[i].join(','), i);
  const perm = new Array(54);
  for (let o = 0; o < 54; o++) {
    const n = slot.get(matApply(M, pos[o]).join(',') + '|' + matApply(M, nor[o]).join(','));
    perm[n] = o;
  }
  // Face permutation: original face f's centre lands on the face whose axis is M(axis_f).
  const g = new Array(6), gInv = new Array(6);
  for (let f = 0; f < 6; f++) {
    const a = matApply(M, FACE_AXIS[f]);
    g[f] = FACE_AXIS.findIndex((x) => x[0] === a[0] && x[1] === a[1] && x[2] === a[2]);
    gInv[g[f]] = f;
  }
  const mapBackMove = new Array(18);
  for (let m = 0; m < 18; m++) mapBackMove[m] = gInv[(m / 3) | 0] * 3 + (m % 3);
  return { perm, mapBackMove };
}

const ROT_IDENTITY = { perm: Array.from({ length: 54 }, (_, i) => i), mapBackMove: Array.from({ length: 18 }, (_, i) => i) };
const ROTATIONS = [
  ROT_IDENTITY,
  buildRotation([[1, 0, 0], [0, 0, -1], [0, 1, 0]]),  // about the R-L axis: slice axis becomes F-B
  buildRotation([[0, -1, 0], [1, 0, 0], [0, 0, 1]]),  // about the F-B axis: slice axis becomes R-L
];

function applyPerm(s, perm) {
  const out = new Array(54);
  for (let i = 0; i < 54; i++) out[i] = s[perm[i]];
  return out.join('');
}

/** Replay moves on a cube; true iff they solve it. Used to verify every translated candidate. */
function solvesCube(cube, moves) {
  let c = cube;
  for (const m of moves) c = multiply(c, MOVE_CUBE[m]);
  return isSolved(c);
}

/**
 * Solve one cube.
 * Phase A: first solution at cap 22, baseline-style (phase 2 attempted at every subgroup
 * arrival), on six views — three slice axes times (cube, inverse); keep the shortest verified
 * solution. This alone lands ~20-22 moves very fast. Phase B: branch-and-bound improvement —
 * repeatedly search all views for a solution strictly shorter than the best so far, under one
 * shared node budget for the whole cube. Nothing needs to be proven: if the budget runs out
 * mid-search we keep the best solution found. The budget is counted in nodes, never in
 * wall-clock time, so runs are deterministic.
 */
const IMPROVE_BUDGET = 10000000; // nodes per cube for phase B (tuned by local measurement)

function solveCube(cube, facelets) {
  if (isSolved(cube)) return [];
  // Build the views: three slice axes, each with the cube and its inverse. finish() translates
  // a view's solution back into moves on the original cube.
  const views = [];
  for (const rot of ROTATIONS) {
    const rc = rot === ROT_IDENTITY ? cube : fromFacelets(applyPerm(facelets, rot.perm));
    if (!rc) continue;
    views.push({ c: rc, coords: coordsOf(rc), finish: (mv) => mv.map((m) => rot.mapBackMove[m]) });
    const ic = inverseCube(rc);
    views.push({ c: ic, coords: coordsOf(ic), finish: (mv) => invertSolution(mv).map((m) => rot.mapBackMove[m]) });
  }

  // Phase A: first solution per view; keep the shortest that verifies on the original cube.
  let best = null;
  const live = [];
  for (const v of views) {
    nodes = 0;
    nodeBudget = 3000000;
    const sol = searchCapped(v.c, v.coords, 22);
    if (!sol) continue;
    const cand = v.finish(sol);
    if (!solvesCube(cube, cand)) continue;
    live.push(v);
    if (!best || cand.length < best.length) best = cand;
  }
  if (!best) return []; // unreachable in practice; an empty answer is at least format-valid

  // Phase B: improvement rounds over all live views under one shared node budget. Each search
  // call gets only a slice of what remains, so one hard view can never starve the others.
  nodes = 0;
  const budgetEnd = IMPROVE_BUDGET;
  const CALL_SLICE = 3000000;
  let improved = true;
  while (improved && nodes < budgetEnd && best.length > 14) {
    improved = false;
    for (const v of live) {
      if (nodes >= budgetEnd) break;
      nodeBudget = Math.min(budgetEnd, nodes + CALL_SLICE);
      const sol = searchCapped(v.c, v.coords, best.length - 1);
      if (!sol) continue;
      const cand = v.finish(sol);
      if (cand.length < best.length && solvesCube(cube, cand)) { best = cand; improved = true; }
    }
  }
  return best;
}

/** If moves solve the inverse cube, the reversed inverse moves solve the original. */
function invertSolution(moves) {
  const out = [];
  for (let i = moves.length - 1; i >= 0; i--) {
    const m = moves[i];
    const face = (m / 3) | 0, kind = m % 3;
    out.push(face * 3 + (kind === 1 ? 1 : kind === 0 ? 2 : 0));
  }
  return out;
}

function moveName(m) {
  return FACE_NAME[(m / 3) | 0] + MOVE_SUFFIX[m % 3];
}

// ---------------------------------------------------------------------------

function main() {
  initTables();
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  for (const id of readdirSync(I).sort()) {
    let text = '';
    try {
      const raw = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
      const cube = fromFacelets(raw);
      if (cube !== null) text = solveCube(cube, raw).map(moveName).join(' ');
    } catch {
      text = '';
    }
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), text + '\n');
  }
}

main();
