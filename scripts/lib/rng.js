'use strict';
// Deterministic seeded random numbers (mulberry32). Pure integer/float arithmetic only, so the
// generated data is identical on every platform and Node version.
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeRng(seed) {
  const r = mulberry32(seed);
  const api = {
    random: r,
    uniform: (lo, hi) => lo + (hi - lo) * r(),
    int: (lo, hi) => lo + Math.floor(r() * (hi - lo + 1)),      // inclusive
    chance: (p) => r() < p,
    pick: (arr) => arr[Math.floor(r() * arr.length)],
    // Approximately normal(0, sd) via Irwin-Hall (sum of 12 uniforms - 6); avoids Math.log/cos.
    normal: (sd) => { let s = 0; for (let i = 0; i < 12; i++) s += r(); return (s - 6) * sd; }
  };
  return api;
}

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const r4 = (x) => Math.round(x * 10000) / 10000;

module.exports = { makeRng, clamp, r4 };
