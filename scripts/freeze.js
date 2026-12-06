#!/usr/bin/env node
'use strict';
// Records sha256 hashes of the engine, evaluation code, dev data and tuned thresholds in
// eval/FROZEN.json. Run once, after tuning on dev and BEFORE the held-out set exists.
const fs = require('fs');
const path = require('path');
const B = require('../src/engine.js');
const { hashFile } = require('./lib/hash');

const ROOT = path.join(__dirname, '..');
const target = path.join(ROOT, 'eval/FROZEN.json');
if (fs.existsSync(target)) { console.error('eval/FROZEN.json already exists.'); process.exit(1); }
const FILES = ['src/engine.js', 'scripts/eval.js', 'scripts/lib/evaluate.js', 'scripts/lib/truth.js', 'scripts/lib/rng.js',
  'scripts/lib/hash.js', 'scripts/generate-dev.js', 'data/dev.json', 'eval/tuning.json', 'eval/dev_results.json'];
const out = {
  frozenAt: new Date().toISOString(),
  note: 'Frozen after tuning on the dev set and before the held-out generator was written. Hashes are sha256 of the file with CRLF normalised to LF.',
  thresholds: { disagreementMethod: B.DEFAULTS.disagreementMethod, disagreementThreshold: B.DEFAULTS.disagreementThreshold, fragilityPoints: B.DEFAULTS.fragilityPoints },
  sha256: Object.fromEntries(FILES.map((f) => [f, hashFile(path.join(ROOT, f))]))
};
fs.writeFileSync(target, JSON.stringify(out, null, 2) + '\n');
console.log(JSON.stringify(out, null, 2));
