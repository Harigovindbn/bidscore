'use strict';
// Shared test fixtures (not a test file itself: node --test only picks up *.test.js here).
function hand() {
  return {
    title: 'Hand example',
    scale: { min: 1, max: 5 },
    criteria: [{ name: 'Fit', weight: 50 }, { name: 'Cost', weight: 30 }, { name: 'Support', weight: 20 }],
    vendors: [{ name: 'A' }, { name: 'B' }],
    evaluators: [{ name: 'E1' }, { name: 'E2' }],
    requirements: [],
    compliance: [[], []],
    scores: [
      [[5, 3, 1], [3, 5, 3]],
      [[3, 3, 3], [3, 3, 5]]
    ]
  };
}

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

// Random valid evaluation; continuous scores so exact ties are (almost surely) absent.
function randomEvaluation(seed, opts) {
  opts = opts || {};
  const r = mulberry32(seed);
  const int = (lo, hi) => lo + Math.floor(r() * (hi - lo + 1));
  const nC = opts.nC || int(2, 8), nV = opts.nV || int(2, 6), nE = opts.nE || int(1, 4);
  const min = opts.integer ? 1 : 0, max = opts.integer ? 5 : 10;
  const sc = () => (opts.integer ? int(min, max) : min + r() * (max - min));
  return {
    title: 'R' + seed,
    scale: { min, max },
    criteria: Array.from({ length: nC }, (_, i) => ({ name: 'C' + i, weight: opts.zeroWeights && i === 0 ? 0 : int(1, 40) })),
    vendors: Array.from({ length: nV }, (_, i) => ({ name: 'V' + i })),
    evaluators: Array.from({ length: nE }, (_, i) => ({ name: 'E' + i })),
    requirements: [],
    compliance: Array.from({ length: nV }, () => []),
    scores: Array.from({ length: nE }, () => Array.from({ length: nV }, () => Array.from({ length: nC }, sc)))
  };
}

module.exports = { hand, randomEvaluation, mulberry32 };
