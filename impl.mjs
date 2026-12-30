// Last-Line Deduper: keep each distinct line at its last occurrence, in order.
// Backward byte walk; <=2B direct bitmap, <=7B and 8-15B exact packed int32
// keys in open-addressing tables, >15B sampled-chunk hash table with full
// byte verification against a copied pool. Kept lines compacted in place.
import { readFileSync, writeFileSync, readdirSync } from "node:fs";

const argvIn = process.argv[2];
let inPath = argvIn;
let outPath = process.argv[3];
if (!inPath) {
  const name = readdirSync("/input")[0];
  inPath = "/input/" + name;
  outPath = "/output/" + name.replace(/\.in$/, ".out");
}
const buf = readFileSync(inPath);
const n = buf.length;

if (n === 0 || buf.indexOf(10) === n - 1) {
  writeFileSync(outPath, buf);
} else {
  let size = 1024;
  while (size < n / 32 && size < 524288) size <<= 1;
  let mask = size - 1;
  let shift = 32 - Math.log2(size);
  let keys = new Int32Array(size * 2);
  let shortCount = 0;
  const small = new Uint8Array(65792);

  let msize = 1024;
  while (msize < n / 64 && msize < 262144) msize <<= 1;
  let mmask = msize - 1;
  let mshift = 32 - Math.log2(msize);
  let mkeys = null;
  let midCount = 0;

  let lsize = 1024;
  while (lsize < n / 32 && lsize < 524288) lsize <<= 1;
  let lmask = lsize - 1;
  let lshift = 32 - Math.log2(lsize);
  let loff = null;
  let llen = null;
  let lhash = null;
  let locc = null;
  let longCount = 0;
  let pool = null;
  let poolPos = 0;

  function growShort() {
    const old = keys;
    size <<= 1; mask = size - 1; shift = 32 - Math.log2(size);
    keys = new Int32Array(size * 2);
    for (let i = 0; i < old.length; i += 2) {
      const b = old[i + 1];
      if (b === 0) continue;
      const a = old[i];
      let h = Math.imul(a ^ b, 2654435761) >>> shift;
      while (keys[h * 2 + 1] !== 0) h = (h + 1) & mask;
      keys[h * 2] = a; keys[h * 2 + 1] = b;
    }
  }
  function growMid() {
    const old = mkeys;
    msize <<= 1; mmask = msize - 1; mshift = 32 - Math.log2(msize);
    mkeys = new Int32Array(msize * 4);
    for (let i = 0; i < old.length; i += 4) {
      const d = old[i + 3];
      if (d === 0) continue;
      let h = Math.imul(old[i] ^ old[i + 1] ^ old[i + 2] ^ d, 2654435761) >>> mshift;
      while (mkeys[h * 4 + 3] !== 0) h = (h + 1) & mmask;
      mkeys[h * 4] = old[i]; mkeys[h * 4 + 1] = old[i + 1];
      mkeys[h * 4 + 2] = old[i + 2]; mkeys[h * 4 + 3] = d;
    }
  }
  function growLong() {
    const oOff = loff, oLen = llen, oHash = lhash, oOcc = locc;
    lsize <<= 1; lmask = lsize - 1; lshift = 32 - Math.log2(lsize);
    loff = new Int32Array(lsize); llen = new Int32Array(lsize);
    lhash = new Int32Array(lsize); locc = new Uint8Array(lsize);
    for (let i = 0; i < oOcc.length; i++) {
      if (!oOcc[i]) continue;
      let h = oHash[i] >>> lshift;
      while (locc[h]) h = (h + 1) & lmask;
      locc[h] = 1; loff[h] = oOff[i]; llen[h] = oLen[i]; lhash[h] = oHash[i];
    }
  }

  let dest = n;
  let end = n - 1;
  while (end >= 0) {
    let start = end - 1;
    while (start >= 0 && buf[start] !== 10) start--;
    start++;
    const len = end - start;
    let isNew;
    if (len <= 2) {
      const idx = len === 0 ? 0 : len === 1 ? 1 + buf[start] : 257 + ((buf[start] << 8) | buf[start + 1]);
      isNew = !small[idx];
      small[idx] = 1;
    } else if (len <= 7) {
      let a = buf[start] | (buf[start + 1] << 8) | (buf[start + 2] << 16);
      let b = (len + 1) << 24;
      if (len > 3) a |= buf[start + 3] << 24;
      if (len > 4) b |= buf[start + 4];
      if (len > 5) b |= buf[start + 5] << 8;
      if (len > 6) b |= buf[start + 6] << 16;
      let h = Math.imul(a ^ b, 2654435761) >>> shift;
      while (true) {
        const i = h << 1;
        if (keys[i + 1] === 0) {
          keys[i] = a; keys[i + 1] = b; isNew = true;
          if (++shortCount > size * 0.7) growShort();
          break;
        }
        if (keys[i] === a && keys[i + 1] === b) { isNew = false; break; }
        h = (h + 1) & mask;
      }
    } else if (len <= 15) {
      if (!mkeys) mkeys = new Int32Array(msize * 4);
      const a = buf[start] | (buf[start + 1] << 8) | (buf[start + 2] << 16) | (buf[start + 3] << 24);
      const b = buf[start + 4] | (buf[start + 5] << 8) | (buf[start + 6] << 16) | (buf[start + 7] << 24);
      let c = 0;
      if (len > 8) c = buf[start + 8];
      if (len > 9) c |= buf[start + 9] << 8;
      if (len > 10) c |= buf[start + 10] << 16;
      if (len > 11) c |= buf[start + 11] << 24;
      let d = (len + 1) << 24;
      if (len > 12) d |= buf[start + 12];
      if (len > 13) d |= buf[start + 13] << 8;
      if (len > 14) d |= buf[start + 14] << 16;
      let h = Math.imul(a ^ b ^ c ^ d, 2654435761) >>> mshift;
      while (true) {
        const i = h << 2;
        if (mkeys[i + 3] === 0) {
          mkeys[i] = a; mkeys[i + 1] = b; mkeys[i + 2] = c; mkeys[i + 3] = d;
          isNew = true;
          if (++midCount > msize * 0.7) growMid();
          break;
        }
        if (mkeys[i] === a && mkeys[i + 1] === b && mkeys[i + 2] === c && mkeys[i + 3] === d) {
          isNew = false; break;
        }
        h = (h + 1) & mmask;
      }
    } else {
      if (!locc) {
        loff = new Int32Array(lsize); llen = new Int32Array(lsize);
        lhash = new Int32Array(lsize); locc = new Uint8Array(lsize);
      }
      let hash;
      if (len <= 128) {
        hash = len | 0;
        for (let i = start; i < end; i++) hash = Math.imul(hash ^ buf[i], 16777619);
      } else {
        hash = len | 0;
        for (let k = 0; k < 16; k++) {
          const q = start + ((len * k) >> 4) - (k === 15 ? 4 : 0);
          hash = Math.imul(hash ^ (buf[q] | (buf[q + 1] << 8) | (buf[q + 2] << 16) | (buf[q + 3] << 24)), 2654435761);
        }
      }
      hash ^= hash >>> 13;
      let h = hash >>> lshift;
      while (true) {
        if (!locc[h]) {
          if (!pool) pool = Buffer.allocUnsafe(n);
          locc[h] = 1; llen[h] = len; lhash[h] = hash;
          buf.copy(pool, poolPos, start, end);
          loff[h] = poolPos; poolPos += len;
          isNew = true;
          if (++longCount > lsize * 0.7) growLong();
          break;
        }
        if (lhash[h] === hash && llen[h] === len) {
          const o = loff[h];
          let eq;
          if (len > 64) {
            eq = pool.compare(buf, start, end, o, o + len) === 0;
          } else {
            eq = true;
            for (let i = 0; i < len; i++) {
              if (pool[o + i] !== buf[start + i]) { eq = false; break; }
            }
          }
          if (eq) { isNew = false; break; }
        }
        h = (h + 1) & lmask;
      }
    }
    if (isNew) {
      dest -= len + 1;
      if (len > 64) buf.copyWithin(dest, start, end + 1);
      else for (let i = len; i >= 0; i--) buf[dest + i] = buf[start + i];
    }
    if (start === 0) break;
    end = start - 1;
  }
  writeFileSync(outPath, buf.subarray(dest));
}
