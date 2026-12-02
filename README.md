# Rubik's Cube Solver — make.fun

[![make.fun · rubiks-cube-solver-01-run-20261129](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/cryptotainment/rubiks-cube-solver-01-run-20261129/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/cryptotainment/rubiks-cube-solver-01-run-20261129/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)

A Rubik's Cube solver for the [make.fun bounty](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
"Build the best Rubik's Cube solver, 29 November 2026" ($175, 50 places).
One program answers 10 scrambled cubes in a single run.

## How it works

Herbert Kociemba's two-phase algorithm, implemented from scratch in plain
JavaScript (`main.ts`, Node 22 runs it as-is):

- **Phase 1** — IDA* over all 18 moves into the subgroup `<U, D, R2, F2,
  L2, B2>`, guided by BFS pruning tables over (corner twist, E-slice
  positions) and (edge flip, E-slice positions).
- **Phase 2** — IDA* inside the subgroup with the 10 subgroup moves,
  guided by BFS pruning tables over (corner permutation, E-slice order,
  parity) and (edge permutation, E-slice order, parity).
- **The edge over the house baseline:** the baseline (cubejs two-phase)
  stops at its first solution of at most 22 moves. This solver keeps
  searching after the first solution and keeps the shortest one found,
  within a fixed **node budget shared across the set** — cubes that finish
  early hand their remainder to the ones still to come. A first-solution
  guarantee pass runs if the budget ever ends before any solution is found.
- **Deterministic:** the budget counts search nodes, never the clock; no
  randomness and no environment input is read. Two executions on the same
  set write the same bytes.

## Practice-set result (kit's published set, 10 cubes)

| | This solver | House baseline (two-phase 1.0.0) |
|---|---|---|
| Score (of 1,000,000) | **641,301** | 564,967 |
| Solution lengths | 16, 21, 21, 21, 19, 20, 20, 19, 22, 21 (avg 20.0) | 21, 22, 22, 22, 22, 22, 22, 22, 22, 21 (avg 21.8) |
| Answered / passed | 10 / 10 | 10 / 10 |

Score and solutions verified with the kit's own scorer
(`program/scorer/score.ts`); every solution replays to a solved cube.
Runtime on this machine: ~11 s wall for the whole set (limit 60 s);
all 12 move/pruning tables verified element-for-element against the
kit's reference tables during development.

## Run it

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Reads `/input/<id>/cube.txt` (or `$MAKEFUN_INPUT_DIR`) and writes
`/output/<id>/solution.txt` (or `$MAKEFUN_OUTPUT_DIR`) for each instance:
one move string, moves separated by spaces, half-turn metric.

## License

MIT — see [LICENSE](LICENSE).
