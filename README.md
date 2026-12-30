# Last-Line Deduper: fastest Node 22 dedup

[![make.fun](https://img.shields.io/badge/make.fun-bounty-blue)](https://make.fun/bounty/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133)
[![make.fun · u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133](https://make.fun/badge/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133.svg)](https://make.fun/bounty/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133?utm_source=github&utm_medium=readme&utm_campaign=u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133)
[![rank](https://make.fun/badge/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133/karmilanerila/last-line-deduper-max0900/rank.svg)](https://make.fun/bounty/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133)
[![reward](https://make.fun/badge/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133/karmilanerila/last-line-deduper-max0900/reward.svg)](https://make.fun/bounty/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133?utm_source=github&utm_medium=readme&utm_campaign=u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133)

Entry for the make.fun bounty "Last-Line Deduper: fastest Node 22 dedup":
keep each distinct line of a UTF-8 text file at its last occurrence, in
order, byte-exactly, with as little CPU time as possible under Node.js 22.

Design: backward byte walk over the input buffer; lines of at most 2 bytes
use a direct bitmap, lines up to 7 and 8-15 bytes pack exactly into int32
keys in open-addressing tables, longer lines use a hash table (full FNV-1a
up to 128 bytes, sampled chunks beyond) with full byte verification against
a copied pool. Kept lines are compacted in place from the end of the buffer.
Tables are lazily allocated and grow past 70% load, so any input size in the
brief stays correct. `main.ts` only imports `impl.mjs`, so Node does not
type-strip the whole program on every run.

Validated with differential tests against a reference implementation on
synthetic sets matching the brief's line kinds (codes, words, logs,
identifiers, long lines, numbers, other scripts, very short lines, mixture,
single line) plus randomized fuzzing with edge cases.
