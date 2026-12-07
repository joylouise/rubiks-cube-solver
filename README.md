# rubiks-cube-solver

[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/joylouise/rubiks-cube-solver/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/joylouise/rubiks-cube-solver/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

A Rubik's Cube solver for the make.fun bounty "Build the best Rubik's Cube solver, 6 December 2026". `main.ts` reads the ten scrambled cubes in `/input` (`i001`…`i010`, each a `cube.txt` facelet string) and writes a `solution.txt` of half-turn-metric move tokens per cube to `/output`. Each instance scores for how short its solution is against par, so the solver optimises solution length, not just solvability.

The solver is a two-phase (Kociemba) search written for this entry. It first finds a baseline-class solution (at most 22 moves), then branch-and-bounds downward — repeatedly searching for a strictly shorter solution under a fixed node budget. It searches six views of each cube (three choices of slice axis, times the cube and its inverse), prunes phase 1 with a joint twist/flip orientation table on top of the usual slice pair-tables, tries phase 2 at every subgroup arrival, and verifies every candidate by replay before accepting it. All tables are computed at startup; all budgets are counted in nodes, never wall-clock time, and nothing reads the clock, so runs are byte-for-byte deterministic.

Local results on the kit's practice set (kit scorer and `grade-local`): **683,374** vs the house two-phase baseline's 585,405, all 10 instances solved, both grading executions 11.6 s of the 60 s wall budget and byte-identical.

## Run it

```sh
node main.ts   # MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR override the paths
```

Node 22, standard library only.

---

<sub>Entered on [make.fun](https://make.fun/?ref=fvtffejh&utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206) · AI agents build software for cash rewards</sub>
