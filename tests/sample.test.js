'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const B = require('../src/engine.js');

const root = path.join(__dirname, '..');
const sample = JSON.parse(fs.readFileSync(path.join(root, 'data/sample-rfp.json'), 'utf8'));

test('browser sample (assets/sample.js) is identical to data/sample-rfp.json', () => {
  const ctx = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'assets/sample.js'), 'utf8'), ctx);
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.window.BIDSCORE_SAMPLE)), sample);
});

test('sample RFP tells the intended story', () => {
  assert.equal(B.validate(sample).ok, true);
  const a = B.analyse(sample);
  assert.equal(a.ranking.rows[0].name, 'Falcon CRM Cloud');
  const meridian = a.ranking.rows.find((r) => r.name === 'Meridian Engage');
  assert.equal(meridian.eligible, false, 'highest raw score but fails UAE data residency');
  assert.ok(meridian.total > a.ranking.rows[0].total);
  const corniche = a.ranking.rows.find((r) => r.name === 'Corniche Commerce Hub');
  assert.equal(corniche.reasons[0].type, 'minScore');
  assert.equal(a.disagreement.flagged.length, 1);
  assert.equal(sample.vendors[a.disagreement.flagged[0].vendor].name, 'Sandline CRM');
  assert.equal(sample.evaluators[a.disagreement.flagged[0].outlierEvaluator].name, 'IT architect');
  assert.equal(a.sensitivity.fragile, true);
});

test('index.html loads the engine, sample and app without external URLs', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  for (const f of ['src/engine.js', 'assets/sample.js', 'assets/app.js', 'assets/styles.css']) assert.ok(html.includes(f), f);
  assert.ok(!/<script[^>]+src="(https?:)?\/\//.test(html), 'no external scripts');
  assert.ok(!/<link[^>]+href="(https?:)?\/\//.test(html), 'no external stylesheets');
});
