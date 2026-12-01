# Rubik's Cube Solver

[![Rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/UltraViewer/rubiks-cube-solver-20261129/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
[![Reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/UltraViewer/rubiks-cube-solver-20261129/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)

A Rubik's Cube solver for the [make.fun](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129) bounty "Build the best Rubik's Cube solver, 29 November 2026".

## Approach

Herbert Kociemba's two-phase algorithm, implemented from scratch in `main.ts`
(plain JavaScript in a `.ts` file; Node 22 runs it directly). The cube is held
as cubies (corner permutation/orientation, edge permutation/orientation).

- **Phase 1** drives the cube into the subgroup G1 (all corners and edges
  oriented, E-slice edges in the slice) with an IDA* guided by two admissible
  pruning tables (twist+slice, flip+slice).
- **Phase 2** finishes inside G1 with an IDA* guided by two more pruning
  tables (corner permutation + slice permutation, edge permutation + slice
  permutation).
- Every coordinate move table and every pruning table is generated at runtime
  from the cubie simulation, by breadth-first search from the solved state —
  the repository carries no precomputed tables.
- The search keeps the shortest solution found within a fixed node budget of
  40,000,000 nodes per cube, so the work — and the output — is fully
  deterministic: the program never reads the wall clock, the environment, or
  any file outside `/input` and `/bot`.

## Results (kit practice set)

| | Score |
| --- | --- |
| This solver | **666,433** |
| House baseline (two-phase 1.0.0) | 564,967 |

Per-instance points (max 1,000 each): i001 812.5 (16 moves), i002 650 (20),
i003 634.3 (19), i004 555.6 (21), i005 767.3 (19), i006 592 (20),
i007 592 (20), i008 698.6 (19), i009 712 (20), i010 650 (20) — mean 19.6
moves against pars of 14–16. All 10 instances answered; two runs write
byte-identical outputs. Total runtime on the practice set is about 24 seconds,
well inside the 60-second wall.

## Usage

```
MAKEFUN_INPUT_DIR=<input dir> MAKEFUN_OUTPUT_DIR=<output dir> node main.ts
```

Reads `<input>/<id>/cube.txt` (54-letter facelet string, Kociemba order) for
each instance and writes `<output>/<id>/solution.txt` (space-separated moves,
half-turn metric). Defaults to `/input` and `/output` when the environment
variables are unset.
