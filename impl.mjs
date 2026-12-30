// Keep, for every distinct line, only its last occurrence, in the order
// those last occurrences appear. The scan runs from the end of the file
// backwards: the first time a line is met from the right is its last
// occurrence, so it is kept; later meetings from the right are dropped.
// Kept lines are copied towards the end of the same buffer, which builds
// the answer in place with no second output allocation.
//
// Membership tests by line length:
//   0-2 bytes   direct bitmap indexed by the bytes themselves
//   3-7 bytes   exact key packed into two int32 slots, open addressing
//   8-15 bytes  exact key packed into four int32 slots, open addressing
//   16+ bytes   FNV-1a hash table; hits verified byte for byte against a
//               pool copy, because in-place compaction overwrites the
//               original positions of lines already stored
// Every table doubles and rehashes once it passes 70% load, so inputs of
// any size in the brief stay correct, not just the common ones.
import { readFileSync, writeFileSync, readdirSync } from "node:fs";

// The grader drops one file in /input and expects /output/<id>.out;
// explicit argv paths are accepted for local testing.
let inputPath = process.argv[2];
let outputPath = process.argv[3];
if (!inputPath) {
  const only = readdirSync("/input")[0];
  inputPath = "/input/" + only;
  outputPath = "/output/" + only.replace(/\.in$/, ".out");
}
const data = readFileSync(inputPath);
const total = data.length;

// A file with a single line is already its own answer.
if (total === 0 || data.indexOf(10) === total - 1) {
  writeFileSync(outputPath, data);
  process.exit(0);
}

// Short-line table: interleaved [low, high] int32 pairs. The high word
// carries (length + 1) in its top byte, so a zero high word means empty.
let shortSize = 1024;
while (shortSize < total / 8 && shortSize < 4194304) shortSize <<= 1;
let shortMask = shortSize - 1;
let shortShift = 32 - Math.log2(shortSize);
let shortKeys = new Int32Array(shortSize * 2);
let shortUsed = 0;
const tinySeen = new Uint8Array(65792);

// Mid-line table (8-15 bytes): four int32 words per entry, allocated
// lazily so files without such lines never pay for it.
let midSize = 16384;
let midMask = midSize - 1;
let midShift = 32 - Math.log2(midSize);
let midKeys = null;
let midUsed = 0;

// Long-line table: parallel arrays plus the byte pool.
let longSize = 1024;
while (longSize < total / 32 && longSize < 2097152) longSize <<= 1;
let longMask = longSize - 1;
let longShift = 32 - Math.log2(longSize);
let longOff = null;
let longLen = null;
let longHash = null;
let longOcc = null;
let longUsed = 0;
let pool = null;
let poolEnd = 0;

function growShort() {
  const prev = shortKeys;
  shortSize <<= 1;
  shortMask = shortSize - 1;
  shortShift = 32 - Math.log2(shortSize);
  shortKeys = new Int32Array(shortSize * 2);
  for (let i = 0; i < prev.length; i += 2) {
    const hi = prev[i + 1];
    if (hi === 0) continue;
    const lo = prev[i];
    let slot = Math.imul(lo ^ hi, 2654435761) >>> shortShift;
    while (shortKeys[slot * 2 + 1] !== 0) slot = (slot + 1) & shortMask;
    shortKeys[slot * 2] = lo;
    shortKeys[slot * 2 + 1] = hi;
  }
}

function hashMid(w0, w1, w2, w3) {
  let acc = Math.imul(w0 ^ w1, 2654435761);
  acc = Math.imul(acc ^ w2 ^ w3, 2246822519);
  acc ^= acc >>> 13;
  return acc;
}

function growMid() {
  const prev = midKeys;
  midSize <<= 1;
  midMask = midSize - 1;
  midShift = 32 - Math.log2(midSize);
  midKeys = new Int32Array(midSize * 4);
  for (let i = 0; i < prev.length; i += 4) {
    const w3 = prev[i + 3];
    if (w3 === 0) continue;
    let slot = hashMid(prev[i], prev[i + 1], prev[i + 2], w3) >>> midShift;
    while (midKeys[slot * 4 + 3] !== 0) slot = (slot + 1) & midMask;
    midKeys[slot * 4] = prev[i];
    midKeys[slot * 4 + 1] = prev[i + 1];
    midKeys[slot * 4 + 2] = prev[i + 2];
    midKeys[slot * 4 + 3] = w3;
  }
}

function growLong() {
  const pOff = longOff, pLen = longLen, pHash = longHash, pOcc = longOcc;
  longSize <<= 1;
  longMask = longSize - 1;
  longShift = 32 - Math.log2(longSize);
  longOff = new Int32Array(longSize);
  longLen = new Int32Array(longSize);
  longHash = new Int32Array(longSize);
  longOcc = new Uint8Array(longSize);
  for (let i = 0; i < pOcc.length; i++) {
    if (!pOcc[i]) continue;
    let slot = pHash[i] >>> longShift;
    while (longOcc[slot]) slot = (slot + 1) & longMask;
    longOcc[slot] = 1;
    longOff[slot] = pOff[i];
    longLen[slot] = pLen[i];
    longHash[slot] = pHash[i];
  }
}

// Returns true when this 8-15 byte line is new (seen first from the right).
// Kept in its own function so the main loop stays small and hot.
function midIsNew(begin, length) {
  if (!midKeys) midKeys = new Int32Array(midSize * 4);
  const w0 = data[begin] | (data[begin + 1] << 8) | (data[begin + 2] << 16) | (data[begin + 3] << 24);
  const w1 = data[begin + 4] | (data[begin + 5] << 8) | (data[begin + 6] << 16) | (data[begin + 7] << 24);
  let w2 = 0;
  if (length > 8) w2 = data[begin + 8];
  if (length > 9) w2 |= data[begin + 9] << 8;
  if (length > 10) w2 |= data[begin + 10] << 16;
  if (length > 11) w2 |= data[begin + 11] << 24;
  let w3 = (length + 1) << 24;
  if (length > 12) w3 |= data[begin + 12];
  if (length > 13) w3 |= data[begin + 13] << 8;
  if (length > 14) w3 |= data[begin + 14] << 16;
  let slot = hashMid(w0, w1, w2, w3) >>> midShift;
  for (;;) {
    const at = slot << 2;
    if (midKeys[at + 3] === 0) {
      midKeys[at] = w0;
      midKeys[at + 1] = w1;
      midKeys[at + 2] = w2;
      midKeys[at + 3] = w3;
      if (++midUsed > midSize * 0.7) growMid();
      return true;
    }
    if (midKeys[at] === w0 && midKeys[at + 1] === w1 &&
        midKeys[at + 2] === w2 && midKeys[at + 3] === w3) {
      return false;
    }
    slot = (slot + 1) & midMask;
  }
}

let writeAt = total;
let lineEnd = total - 1; // index of the LF that ends the current line
while (lineEnd >= 0) {
  let begin = lineEnd - 1;
  while (begin >= 0 && data[begin] !== 10) begin--;
  begin++;
  const length = lineEnd - begin;
  let keep;
  if (length <= 2) {
    const code = length === 0 ? 0
      : length === 1 ? 1 + data[begin]
      : 257 + ((data[begin] << 8) | data[begin + 1]);
    keep = !tinySeen[code];
    tinySeen[code] = 1;
  } else if (length <= 7) {
    let lo = data[begin] | (data[begin + 1] << 8) | (data[begin + 2] << 16);
    let hi = (length + 1) << 24;
    if (length > 3) lo |= data[begin + 3] << 24;
    if (length > 4) hi |= data[begin + 4];
    if (length > 5) hi |= data[begin + 5] << 8;
    if (length > 6) hi |= data[begin + 6] << 16;
    let slot = Math.imul(lo ^ hi, 2654435761) >>> shortShift;
    for (;;) {
      const at = slot << 1;
      if (shortKeys[at + 1] === 0) {
        shortKeys[at] = lo;
        shortKeys[at + 1] = hi;
        keep = true;
        if (++shortUsed > shortSize * 0.7) growShort();
        break;
      }
      if (shortKeys[at] === lo && shortKeys[at + 1] === hi) {
        keep = false;
        break;
      }
      slot = (slot + 1) & shortMask;
    }
  } else if (length <= 15) {
    keep = midIsNew(begin, length);
  } else {
    if (!longOcc) {
      longOff = new Int32Array(longSize);
      longLen = new Int32Array(longSize);
      longHash = new Int32Array(longSize);
      longOcc = new Uint8Array(longSize);
    }
    let hash = length | 0;
    for (let i = begin; i < lineEnd; i++) {
      hash = Math.imul(hash ^ data[i], 16777619);
    }
    let slot = hash >>> longShift;
    for (;;) {
      if (!longOcc[slot]) {
        if (!pool) pool = Buffer.allocUnsafe(total);
        longOcc[slot] = 1;
        longLen[slot] = length;
        longHash[slot] = hash;
        data.copy(pool, poolEnd, begin, lineEnd);
        longOff[slot] = poolEnd;
        poolEnd += length;
        if (++longUsed > longSize * 0.7) growLong();
        keep = true;
        break;
      }
      if (longHash[slot] === hash && longLen[slot] === length) {
        const stored = longOff[slot];
        let same = true;
        for (let i = 0; i < length; i++) {
          if (pool[stored + i] !== data[begin + i]) { same = false; break; }
        }
        if (same) { keep = false; break; }
      }
      slot = (slot + 1) & longMask;
    }
  }
  if (keep) {
    writeAt -= length + 1;
    for (let i = length; i >= 0; i--) data[writeAt + i] = data[begin + i];
  }
  if (begin === 0) break;
  lineEnd = begin - 1;
}
writeFileSync(outputPath, data.subarray(writeAt));
