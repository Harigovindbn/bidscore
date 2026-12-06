'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const B = require('../src/engine.js');
const { hand, randomEvaluation } = require('./helpers');

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);

function winnerAt(ev, c, x) {
  const w = B.reweight(B.normaliseWeights(ev.criteria), c, x);
  return B.rankVendors(ev, w).winner;
}

test('reweight keeps the sum at 1 and the others in proportion', () => {
  const w = [0.5, 0.3, 0.2];
  const r = B.reweight(w, 0, 0.6);
  close(r.reduce((a, b) => a + b, 0), 1);
  close(r[0], 0.6);
  close(r[1] / r[2], 1.5);
  const all = B.reweight([1, 0, 0], 0, 0.4);          // others were zero -> share equally
  assert.deepEqual(all.map((x) => Math.round(x * 1e9) / 1e9), [0.4, 0.3, 0.3]);
});

test('flip point matches the hand calculation', () => {
  // Criterion 0 (Fit, 50%): totals A(x) = .75x + .4(1-x), B(x) = .5x + .75(1-x); equal at x = 7/12
  const s = B.sensitivity(hand());
  assert.equal(s.winner, 1);
  const fit = s.criteria[0];
  close(fit.up.newWeight, 700 / 12, 1e-9);
  close(fit.up.delta, 700 / 12 - 50, 1e-9);
  assert.equal(fit.up.newWinner, 0);
  assert.equal(fit.down, null);
  assert.equal(s.minFlip.criterion, 0);
  assert.equal(s.fragile, true, '8.33 points <= 10');
  assert.equal(B.sensitivity(hand(), { fragilityPoints: 8 }).fragile, false);
});

test('+/-10 point table matches recomputed totals', () => {
  const ev = hand();
  const s = B.sensitivity(ev);
  s.criteria.forEach((p, c) => {
    for (const [key, d] of [['plus', 10], ['minus', -10]]) {
      const w = B.normaliseWeights(ev.criteria);
      const x = Math.min(1, Math.max(0, w[c] + d / 100));
      const r = B.rankVendors(ev, B.reweight(w, c, x));
      assert.equal(p.table[key].winner, r.winner);
      close(p.table[key].weight, x * 100);
      if (r.margin !== null) close(p.table[key].margin, r.margin);
    }
  });
  assert.equal(s.criteria[0].table.plus.changed, true);   // Fit 60% > 58.3% -> A wins
  assert.equal(s.criteria[0].table.minus.changed, false);
});

test('tied winner is reported as fragile with no flip points', () => {
  const ev = hand();
  ev.scores = [[[3, 3, 3], [3, 3, 3]], [[3, 3, 3], [3, 3, 3]]];
  const s = B.sensitivity(ev);
  assert.equal(s.winner, null);
  assert.equal(s.tied.length, 2);
  assert.equal(s.fragile, true);
});

test('single criterion: nothing can flip', () => {
  const ev = hand();
  ev.criteria = [{ name: 'Only', weight: 1 }];
  ev.scores = ev.scores.map((e) => e.map((row) => [row[0]]));
  const s = B.sensitivity(ev);
  assert.equal(s.minFlip, null);
  assert.equal(s.fragile, false);
});

test('excluded vendors are ignored by sensitivity', () => {
  const ev = hand();
  ev.vendors.push({ name: 'Excellent but non-compliant' });
  ev.scores[0].push([5, 5, 5]); ev.scores[1].push([5, 5, 5]);
  ev.requirements = [{ name: 'R' }];
  ev.compliance = [[true], [true], [false]];
  const s = B.sensitivity(ev);
  assert.equal(s.winner, 1);
  s.criteria.forEach((p) => {
    if (p.up) assert.notEqual(p.up.newWinner, 2);
    if (p.down) assert.notEqual(p.down.newWinner, 2);
  });
});

test('analytic flip points agree with a brute-force grid search (300 random evaluations)', () => {
  const STEP = 0.0005;
  let checked = 0;
  for (let seed = 1; seed <= 300; seed++) {
    const ev = randomEvaluation(seed, { zeroWeights: seed % 10 === 0 });
    const s = B.sensitivity(ev);
    if (s.winner === null) continue;
    const w = B.normaliseWeights(ev.criteria);
    s.criteria.forEach((p, c) => {
      // brute force: walk the grid away from the current weight until the winner changes
      let bruteUp = null, bruteDown = null;
      for (let x = w[c] + STEP; x <= 1 + 1e-12; x += STEP) if (winnerAt(ev, c, Math.min(1, x)) !== s.winner) { bruteUp = Math.min(1, x); break; }
      for (let x = w[c] - STEP; x >= -1e-12; x -= STEP) if (winnerAt(ev, c, Math.max(0, x)) !== s.winner) { bruteDown = Math.max(0, x); break; }
      if (p.up) {
        assert.ok(bruteUp !== null, `seed ${seed} c${c}: analytic up flip ${p.up.newWeight} but grid found none`);
        assert.ok(Math.abs(bruteUp * 100 - p.up.newWeight) <= STEP * 100 + 1e-6, `seed ${seed} c${c} up: ${bruteUp * 100} vs ${p.up.newWeight}`);
        // exactness: just past the analytic point the winner has changed, just before it has not
        const x = p.up.newWeight / 100;
        if (x + 1e-7 <= 1) assert.notEqual(winnerAt(ev, c, x + 1e-7), s.winner);
        assert.equal(winnerAt(ev, c, x - 1e-7), s.winner);
        checked++;
      } else {
        assert.equal(bruteUp, null, `seed ${seed} c${c}: grid flipped up at ${bruteUp} but analytic found none`);
      }
      if (p.down) {
        assert.ok(bruteDown !== null, `seed ${seed} c${c}: analytic down flip but grid found none`);
        assert.ok(Math.abs(bruteDown * 100 - p.down.newWeight) <= STEP * 100 + 1e-6, `seed ${seed} c${c} down: ${bruteDown * 100} vs ${p.down.newWeight}`);
        const x = p.down.newWeight / 100;
        if (x - 1e-7 >= 0) assert.notEqual(winnerAt(ev, c, x - 1e-7), s.winner);
        assert.equal(winnerAt(ev, c, x + 1e-7), s.winner);
        checked++;
      } else {
        assert.equal(bruteDown, null, `seed ${seed} c${c}: grid flipped down at ${bruteDown} but analytic found none`);
      }
    });
  }
  assert.ok(checked > 200, 'enough flip points were exercised: ' + checked);
});

test('minFlip is the smallest change across criteria and directions', () => {
  for (let seed = 400; seed < 460; seed++) {
    const s = B.sensitivity(randomEvaluation(seed));
    if (!s.minFlip) continue;
    const all = s.criteria.flatMap((p) => [p.up, p.down].filter(Boolean).map((x) => Math.abs(x.delta)));
    close(Math.abs(s.minFlip.delta), Math.min(...all));
  }
});
