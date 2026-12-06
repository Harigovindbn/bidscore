'use strict';
// Guards the honesty of the reported numbers: frozen files unchanged, data regenerates
// byte-for-byte from the seeded generators, and stored results reproduce exactly.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const B = require('../src/engine.js');
const { hashFile } = require('../scripts/lib/hash');
const { evaluate } = require('../scripts/lib/evaluate');

const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8').replace(/\r\n/g, '\n');
const json = (f) => JSON.parse(read(f));
const frozen = json('eval/FROZEN.json');

test('frozen files are unchanged since the freeze (sha256, CRLF normalised)', () => {
  for (const [file, hash] of Object.entries(frozen.sha256)) {
    assert.equal(hashFile(path.join(root, file)), hash, file + ' changed after the freeze');
  }
  assert.ok(Object.keys(frozen.sha256).includes('src/engine.js'));
});

test('frozen thresholds are the engine defaults and the dev-tuned values', () => {
  const tuning = json('eval/tuning.json');
  assert.deepEqual(frozen.thresholds, tuning.chosen);
  assert.deepEqual(frozen.thresholds, {
    disagreementMethod: B.DEFAULTS.disagreementMethod,
    disagreementThreshold: B.DEFAULTS.disagreementThreshold,
    fragilityPoints: B.DEFAULTS.fragilityPoints
  });
});

test('dev data regenerates exactly from its seeded generator', () => {
  const g = require('../scripts/generate-dev.js');
  assert.equal(g.serialise(g.PARAMS, g.generate(g.PARAMS)), read('data/dev.json'));
});

test('held-out data regenerates exactly from its seeded generator', () => {
  const g = require('../scripts/generate-holdout.js');
  assert.equal(g.serialise(g.PARAMS, g.generate(g.PARAMS)), read('data/holdout.json'));
});

test('held-out set differs from dev in scale, panel size and size', () => {
  const dev = json('data/dev.json'), ho = json('data/holdout.json');
  assert.deepEqual(dev.params.scale, { min: 1, max: 5 });
  assert.deepEqual(ho.params.scale, { min: 0, max: 10 });
  assert.ok(ho.params.evaluators[1] > dev.params.evaluators[1]);
  assert.equal(dev.scenarios.length, 200);
  assert.equal(ho.scenarios.length, 150);
});

test('stored dev results reproduce exactly', () => {
  const r = evaluate(json('data/dev.json').scenarios, frozen.thresholds);
  assert.deepEqual(Object.assign({ set: 'dev', data: 'data/dev.json' }, JSON.parse(JSON.stringify(r))), json('eval/dev_results.json'));
});

test('stored held-out first run reproduces exactly and ran after the freeze', () => {
  const stored = json('eval/holdout_first_run.json');
  assert.ok(new Date(stored.ranAt) > new Date(frozen.frozenAt), 'held-out run must post-date the freeze');
  assert.equal(stored.frozenAt, frozen.frozenAt);
  const r = evaluate(json('data/holdout.json').scenarios, frozen.thresholds);
  const expected = Object.assign({ set: 'holdout', data: 'data/holdout.json' }, JSON.parse(JSON.stringify(r)));
  delete stored.ranAt; delete stored.frozenAt;
  assert.deepEqual(stored, expected);
});

test('stored error analysis reproduces exactly', () => {
  const { execFileSync } = require('child_process');
  const out = execFileSync(process.execPath, [path.join(root, 'scripts/error-analysis.js'), '--check'], { encoding: 'utf8' });
  assert.match(out, /reproduces exactly/);
});
