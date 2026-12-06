#!/usr/bin/env node
'use strict';
// HELD-OUT generator. Written only AFTER eval/FROZEN.json was created (see git history).
// Deliberately different from the dev generator: 0-10 scale instead of 1-5, more evaluators
// (4-6), wider range of vendors (3-7) and criteria (4-10), more skewed weights, a different
// noise range, bigger evaluator bias, a different minimum-score level and up to 3 or no
// mandatory requirements. 150 scenarios, different seed.
// Usage: node scripts/generate-holdout.js [--check]
const fs = require('fs');
const path = require('path');
const { makeRng, clamp, r4 } = require('./lib/rng');
const { trueFragile } = require('./lib/truth');

const PARAMS = {
  name: 'holdout',
  seed: 777013,
  count: 150,
  scale: { min: 0, max: 10 },
  evaluators: [4, 6],
  vendors: [3, 7],
  criteria: [4, 10],
  weightRange: [1, 50],
  vendorBase: [0.45, 0.8],
  criterionSpread: 0.12,
  evaluatorBiasSd: 0.06,
  noiseSd: [0.05, 0.18],
  plantedCells: [0, 4],
  plantShift: [0.3, 0.65],
  requirements: [0, 3],
  gateFailRate: 0.1,
  knockoutScenarioRate: 0.5,
  knockoutMinNorm: 0.6,           // 6 out of 10
  borderlineRate: 0.25,
  borderlineRange: [0.4, 0.75],
  fragilityPoints: 10
};

function scenario(rng, P, s) {
  const span = P.scale.max - P.scale.min;
  const nE = rng.int(...P.evaluators), nV = rng.int(...P.vendors), nC = rng.int(...P.criteria), nR = rng.int(...P.requirements);
  const weights = [];
  for (let c = 0; c < nC; c++) weights.push(rng.int(...P.weightRange));
  const knock = rng.chance(P.knockoutScenarioRate) ? rng.int(0, nC - 1) : -1;
  const minScore = P.scale.min + P.knockoutMinNorm * span;
  const Q = [];
  for (let v = 0; v < nV; v++) {
    const base = rng.uniform(...P.vendorBase);
    const row = [];
    for (let c = 0; c < nC; c++) row.push(clamp(base + rng.normal(P.criterionSpread), 0.02, 0.98));
    if (knock >= 0 && rng.chance(P.borderlineRate)) row[knock] = rng.uniform(...P.borderlineRange);
    Q.push(row.map(r4));
  }
  const bias = [];
  for (let e = 0; e < nE; e++) bias.push(rng.normal(P.evaluatorBiasSd));
  const noise = rng.uniform(...P.noiseSd);
  const latent = bias.map((b) => Q.map((row) => row.map((q) => q + b + rng.normal(noise))));
  const nPlant = Math.min(rng.int(...P.plantedCells), nV * nC);
  const planted = [], used = new Set();
  while (planted.length < nPlant) {
    const v = rng.int(0, nV - 1), c = rng.int(0, nC - 1), e = rng.int(0, nE - 1);
    if (used.has(v + ':' + c)) continue;
    used.add(v + ':' + c);
    latent[e][v][c] += (Q[v][c] >= 0.5 ? -1 : 1) * rng.uniform(...P.plantShift);
    planted.push({ vendor: v, criterion: c, evaluator: e });
  }
  const scores = latent.map((m) => m.map((row) => row.map((x) => Math.round(P.scale.min + span * clamp(x, 0, 1)))));
  const requirements = [];
  for (let i = 0; i < nR; i++) requirements.push({ name: 'Requirement ' + String.fromCharCode(65 + i) });
  const compliance = Q.map(() => requirements.map(() => !rng.chance(P.gateFailRate)));
  const gateFail = [], knockoutFail = [];
  Q.forEach((row, v) => {
    if (compliance[v].includes(false)) gateFail.push(v);
    if (knock >= 0 && row[knock] < P.knockoutMinNorm) knockoutFail.push(v);
  });
  const elig = Q.map((_, v) => !gateFail.includes(v) && !knockoutFail.includes(v));
  const tf = trueFragile(Q, weights, elig, P.fragilityPoints);
  return {
    id: P.name + '-' + String(s + 1).padStart(3, '0'),
    evaluation: {
      title: 'Held-out RFP ' + (s + 1),
      scale: P.scale,
      criteria: weights.map((w, c) => Object.assign({ name: 'Criterion ' + (c + 1), weight: w }, c === knock ? { minScore } : {})),
      vendors: Q.map((_, v) => ({ name: 'Vendor ' + String.fromCharCode(65 + v) })),
      evaluators: bias.map((_, e) => ({ name: 'Evaluator ' + (e + 1) })),
      requirements, compliance, scores
    },
    truth: { quality: Q, noiseSd: r4(noise), evaluatorBias: bias.map(r4), trueWinner: tf.winner },
    labels: { disagreement: planted, fragile: tf.fragile, gateFail, knockoutFail }
  };
}

function generate(P) {
  const rng = makeRng(P.seed);
  const out = [];
  for (let s = 0; s < P.count; s++) out.push(scenario(rng, P, s));
  return out;
}

function serialise(P, scenarios) {
  return '{\n"generator": "scripts/generate-holdout.js",\n"params": ' + JSON.stringify(P) +
    ',\n"scenarios": [\n' + scenarios.map((s) => JSON.stringify(s)).join(',\n') + '\n]\n}\n';
}

if (require.main === module) {
  const out = path.join(__dirname, '..', 'data', 'holdout.json');
  const text = serialise(PARAMS, generate(PARAMS));
  if (process.argv.includes('--check')) {
    if (fs.readFileSync(out, 'utf8').replace(/\r\n/g, '\n') !== text) { console.error('data/holdout.json does not match the generator output'); process.exit(1); }
    console.log('data/holdout.json reproduces exactly');
  } else {
    if (fs.existsSync(out) && !process.argv.includes('--force')) { console.error('data/holdout.json exists; use --check'); process.exit(1); }
    fs.writeFileSync(out, text);
    const sc = JSON.parse(text).scenarios;
    console.log('wrote', out, sc.length, 'scenarios;',
      'fragile', sc.filter((x) => x.labels.fragile).length,
      'planted cells', sc.reduce((a, x) => a + x.labels.disagreement.length, 0),
      'gate fails', sc.reduce((a, x) => a + x.labels.gateFail.length, 0),
      'knockouts', sc.reduce((a, x) => a + x.labels.knockoutFail.length, 0));
  }
}

module.exports = { PARAMS, generate, serialise };
