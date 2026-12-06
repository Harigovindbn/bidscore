'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const B = require('../src/engine.js');
const { hand } = require('./helpers');

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);

test('weights are normalised to sum to 1', () => {
  assert.deepEqual(B.normaliseWeights([2, 2, 4]), [0.25, 0.25, 0.5]);
  assert.deepEqual(B.normaliseWeights([{ weight: 1 }, { weight: 3 }]), [0.25, 0.75]);
  assert.deepEqual(B.normaliseWeights([0, 5]), [0, 1]);
  assert.throws(() => B.normaliseWeights([0, 0]), /zero/);
  assert.throws(() => B.normaliseWeights([1, -1]), />= 0/);
  assert.throws(() => B.normaliseWeights([1, NaN]), />= 0/);
});

test('criterion means average the evaluators', () => {
  assert.deepEqual(B.criterionMeans(hand()), [[4, 3, 2], [3, 4, 4]]);
});

test('weighted totals match a hand-computed example', () => {
  // A: means [4,3,2] -> normalised [.75,.5,.25]; .5*.75 + .3*.5 + .2*.25 = .575
  // B: means [3,4,4] -> normalised [.5,.75,.75]; .5*.5 + .3*.75 + .2*.75 = .625
  const t = B.computeTotals(hand());
  close(t[0].total, 57.5);
  close(t[1].total, 62.5);
  close(t[0].onScale, 3.3);
  close(t[1].onScale, 3.5);
});

test('scaling all weights by a constant does not change totals', () => {
  const ev = hand();
  const a = B.computeTotals(ev).map((x) => x.total);
  ev.criteria.forEach((c) => { c.weight *= 7; });
  const b = B.computeTotals(ev).map((x) => x.total);
  a.forEach((x, i) => close(x, b[i]));
});

test('weights override is renormalised', () => {
  const t = B.computeTotals(hand(), [1, 0, 0]);
  close(t[0].total, 75);
  close(t[1].total, 50);
  assert.throws(() => B.computeTotals(hand(), [1, 1]), /one value per criterion/);
});

test('0-10 scale normalises against the span', () => {
  const ev = hand();
  ev.scale = { min: 0, max: 10 };
  ev.scores = [[[10, 5, 0], [0, 0, 0]], [[10, 5, 0], [10, 10, 10]]];
  const t = B.computeTotals(ev);
  close(t[0].total, 50 + 15);          // .5*1 + .3*.5 + 0
  close(t[1].total, 50);
});

test('ranking orders vendors and reports the margin', () => {
  const r = B.rankVendors(hand());
  assert.equal(r.winner, 1);
  assert.equal(r.runnerUp, 0);
  close(r.margin, 5);
  assert.deepEqual(r.rows.map((x) => [x.name, x.rank]), [['B', 1], ['A', 2]]);
});

test('ties share a rank (1,1,3) and there is no single winner', () => {
  const ev = hand();
  ev.vendors.push({ name: 'C' }, { name: 'D' });
  ev.compliance.push([], []);
  ev.scores[0].push([3, 5, 3], [1, 1, 1]);
  ev.scores[1].push([3, 3, 5], [1, 1, 1]);
  const r = B.rankVendors(ev);
  assert.equal(r.winner, null);
  assert.deepEqual(r.tied.sort(), [1, 2]);
  assert.equal(r.margin, 0);
  const byName = Object.fromEntries(r.rows.map((x) => [x.name, x.rank]));
  assert.deepEqual(byName, { B: 1, C: 1, A: 3, D: 4 });
});

test('a vendor failing a mandatory requirement cannot win', () => {
  const ev = hand();
  ev.requirements = [{ name: 'UAE data residency' }];
  ev.compliance = [[true], [false]];
  const r = B.rankVendors(ev);
  assert.equal(r.winner, 0);
  const b = r.rows.find((x) => x.name === 'B');
  assert.equal(b.eligible, false);
  assert.equal(b.rank, null);
  assert.match(b.reasons[0].detail, /Fails mandatory/);
  assert.equal(r.rows[r.rows.length - 1].name, 'B', 'excluded vendors are listed last');
  assert.equal(r.margin, null, 'only one eligible vendor: no margin');
  const f = B.mandatoryFailures(ev);
  assert.equal(f.length, 1);
  assert.equal(f[0].vendor, 1);
});

test('unconfirmed (null) compliance also excludes', () => {
  const ev = hand();
  ev.requirements = [{ name: 'Arabic UI' }];
  ev.compliance = [[null], [true]];
  const f = B.mandatoryFailures(ev);
  assert.equal(f[0].vendor, 0);
  assert.match(f[0].reasons[0].detail, /not confirmed/);
});

test('minimum-score knockout uses the mean; equal to the minimum passes', () => {
  const ev = hand();
  ev.criteria[2].minScore = 3;            // A mean 2 -> fails, B mean 4 -> passes
  let f = B.mandatoryFailures(ev);
  assert.deepEqual(f.map((x) => x.vendor), [0]);
  assert.equal(f[0].reasons[0].type, 'minScore');
  ev.criteria[2].minScore = 2;            // A mean exactly 2 -> passes
  f = B.mandatoryFailures(ev);
  assert.equal(f.length, 0);
});

test('no eligible vendor means no winner', () => {
  const ev = hand();
  ev.requirements = [{ name: 'X' }];
  ev.compliance = [[false], [false]];
  const r = B.rankVendors(ev);
  assert.equal(r.winner, null);
  assert.equal(r.eligibleCount, 0);
  const s = B.sensitivity(ev);
  assert.equal(s.winner, null);
  assert.equal(s.fragile, false);
});

test('blank scores are skipped in means; fully blank cells count as the minimum', () => {
  const ev = hand();
  ev.scores[1][0][0] = null;              // A fit: only E1's 5
  ev.scores[0][1][2] = null; ev.scores[1][1][2] = null; // B support: nobody
  assert.deepEqual(B.criterionMeans(ev), [[5, 3, 2], [3, 4, null]]);
  const v = B.validate(ev);
  assert.equal(v.ok, true);
  assert.match(v.warnings[0], /3 score\(s\) are blank/);
  const t = B.computeTotals(ev);
  close(t[1].total, 100 * (0.5 * 0.5 + 0.3 * 0.75 + 0));
});

test('disagreement: leave-one-out spread and outlier evaluator', () => {
  const ev = hand();
  ev.evaluators.push({ name: 'E3' }, { name: 'E4' });
  ev.scores.push([[5, 3, 3], [3, 5, 3]], [[5, 3, 1], [3, 1, 3]]);
  // A/Fit scores [5,3,5,5]: E2 is 2 away from the others' mean 5 -> 2/4 = 0.5
  // B/Cost scores [5,3,5,1]: E4 is |1 - 13/3| = 3.33 away -> 0.8333
  const d = B.disagreements(ev, { method: 'loo', threshold: 0.5 });
  const cell = (v, c) => d.cells.find((x) => x.vendor === v && x.criterion === c);
  close(cell(0, 0).spread, 0.5);
  assert.equal(cell(0, 0).flagged, true, 'threshold is inclusive');
  assert.equal(cell(0, 0).outlierEvaluator, 1);
  close(cell(1, 1).spread, (13 / 3 - 1) / 4);
  assert.equal(cell(1, 1).outlierEvaluator, 3);
  assert.equal(cell(1, 0).spread, 0);
  assert.equal(cell(1, 0).flagged, false);
  const d2 = B.disagreements(ev, { method: 'loo', threshold: 0.51 });
  assert.equal(d2.cells.find((x) => x.vendor === 0 && x.criterion === 0).flagged, false);
});

test('disagreement: range and sd methods', () => {
  const ev = hand();   // A/Fit [5,3] -> range 2/4 = .5, sd 1/4 = .25
  const r = B.disagreements(ev, { method: 'range', threshold: 0.5 });
  close(r.cells[0].spread, 0.5);
  const s = B.disagreements(ev, { method: 'sd', threshold: 0.5 });
  close(s.cells[0].spread, 0.25);
  assert.equal(s.cells[0].flagged, false);
  assert.throws(() => B.disagreements(ev, { method: 'nope' }), /Unknown/);
});

test('disagreement: a cell with fewer than two scores is never flagged', () => {
  const ev = hand();
  ev.scores[1][0][0] = null;
  const d = B.disagreements(ev, { method: 'range', threshold: 0 });
  assert.equal(d.cells[0].n, 1);
  assert.equal(d.cells[0].flagged, false);
});

test('defaults come from the frozen tuning', () => {
  const tuning = require('../eval/tuning.json');
  assert.equal(B.DEFAULTS.disagreementMethod, tuning.chosen.disagreementMethod);
  assert.equal(B.DEFAULTS.disagreementThreshold, tuning.chosen.disagreementThreshold);
  assert.equal(B.DEFAULTS.fragilityPoints, tuning.chosen.fragilityPoints);
});

test('validation catches malformed input', () => {
  const bad = (mut, re) => {
    const ev = hand(); mut(ev);
    const v = B.validate(ev);
    assert.equal(v.ok, false, 'expected invalid');
    assert.ok(v.errors.some((e) => re.test(e)), v.errors.join(' | '));
    assert.throws(() => B.computeTotals(ev), /Invalid evaluation/);
  };
  assert.equal(B.validate(hand()).ok, true);
  assert.equal(B.validate(null).ok, false);
  bad((ev) => { ev.scale = { min: 5, max: 1 }; }, /Scale/);
  bad((ev) => { ev.criteria = []; }, /criteria/);
  bad((ev) => { ev.criteria[0].weight = -1; }, /weight/);
  bad((ev) => { ev.criteria[0].weight = '10'; }, /weight/);
  bad((ev) => { ev.criteria.forEach((c) => { c.weight = 0; }); }, /above 0/);
  bad((ev) => { ev.criteria[1].name = '  '; }, /needs a name/);
  bad((ev) => { ev.vendors[0].name = ''; }, /Vendor 1/);
  bad((ev) => { ev.scores[0][0][0] = 6; }, /outside the scale/);
  bad((ev) => { ev.scores[0][0][0] = 'x'; }, /not a number/);
  bad((ev) => { ev.scores[0][0].pop(); }, /one value per criterion/);
  bad((ev) => { ev.scores.pop(); }, /one entry per evaluator/);
  bad((ev) => { ev.criteria[0].minScore = 9; }, /minimum score/);
  bad((ev) => { ev.requirements = [{ name: 'R' }]; ev.compliance = [[true]]; }, /compliance/);
  bad((ev) => { ev.requirements = [{ name: 'R' }]; ev.compliance = [['yes'], [true]]; }, /true, false or null/);
});

test('analyse bundles all outputs', () => {
  const a = B.analyse(hand());
  assert.equal(a.validation.ok, true);
  assert.equal(a.ranking.winner, 1);
  assert.equal(a.sensitivity.winner, 1);
  assert.equal(a.totals.length, 2);
  assert.ok(Array.isArray(a.disagreement.cells));
});
