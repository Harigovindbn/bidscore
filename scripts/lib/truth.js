'use strict';
// Ground-truth labelling, written independently of src/engine.js (brute force, no shared code),
// so the evaluation does not grade the engine against itself.
//
// "fragile" (true label): using the TRUE noise-free quality matrix and the TRUE eligible set,
// the true winner stops being the unique leader when any single criterion's weight is moved
// by 10 percentage points up or down (others rescaled proportionally, weight clamped to 0..100%).
// Because every vendor's total is linear in that weight, checking the two end points is exact.

function normalise(ws) { const s = ws.reduce((a, b) => a + b, 0); return ws.map((w) => w / s); }

function winnerOf(Q, w, elig) {
  let best = -1, bestT = -Infinity, tie = false;
  for (let v = 0; v < Q.length; v++) {
    if (!elig[v]) continue;
    let t = 0;
    for (let c = 0; c < w.length; c++) t += w[c] * Q[v][c];
    if (t > bestT + 1e-12) { best = v; bestT = t; tie = false; }
    else if (Math.abs(t - bestT) <= 1e-12) tie = true;
  }
  return tie ? null : best;
}

function shifted(w, c, x) {
  const rest = 1 - w[c];
  return w.map((wk, k) => (k === c ? x : (rest > 1e-12 ? wk * (1 - x) / rest : (1 - x) / (w.length - 1))));
}

function trueFragile(Q, rawWeights, elig, points) {
  const w = normalise(rawWeights);
  const nElig = elig.filter(Boolean).length;
  if (nElig < 2) return { fragile: false, winner: nElig === 1 ? elig.indexOf(true) : null };
  const W = winnerOf(Q, w, elig);
  if (W === null) return { fragile: true, winner: null };
  const d = points / 100;
  for (let c = 0; c < w.length; c++) {
    for (const x of [Math.min(1, w[c] + d), Math.max(0, w[c] - d)]) {
      if (winnerOf(Q, shifted(w, c, x), elig) !== W) return { fragile: true, winner: W };
    }
  }
  return { fragile: false, winner: W };
}

module.exports = { trueFragile, winnerOf, normalise };
