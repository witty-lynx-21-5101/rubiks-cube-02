# Rubik's Cube Solver — two-phase

[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

A Rubik's Cube solver for make.fun's `rubiks-cube-solver-01-run-20261206`
bounty. One program answers a set of 10 scrambled 3×3×3 cubes, each with a
move string that solves it, as short as the search can find.

## The solver

Herbert Kociemba's two-phase algorithm, implemented from scratch in a single
`main.ts` (Node 22, standard library only, no installs, no network):

- A cubie model (corners + edges, orientations) with the 18 face moves.
- Coordinates: corner twist (2187), edge flip (2048), slice-edge placement
  (11880), corner/edge permutations (20160 each) and corner parity, with move
  tables and BFS pruning tables built deterministically at startup.
- Phase 1 searches into the subgroup `<U, D, R2, F2, L2, B2>` by iterative
  deepening; phase 2 finishes inside it. The search keeps the shortest
  solution found instead of stopping at the first one.
- The search spends a fixed node budget per cube (50M nodes, at most 20000
  phase-1 solutions per depth) — never the wall clock — so two runs write
  byte-identical outputs.

## Run

```sh
node main.ts   # reads /input/<id>/cube.txt, writes /output/<id>/solution.txt
```

Locally, `MAKEFUN_INPUT_DIR` / `MAKEFUN_OUTPUT_DIR` stand in for `/input` /
`/output` (as the kit's starter does). `NODE_BUDGET` / `P1_CAP` override the
node budget and the per-depth phase-1 cap.

## Practice score

On this run's kit practice set (10 cubes, scramble lengths 16–18, par 14–16), all 10 solved in about 22 s on this machine, solutions of 18–21 moves:

**Score 667,388** — inside the 60 s wall budget. The house baseline is make.fun's own two-phase 1.0.0; a reward needs a score strictly above it on the scored set.
