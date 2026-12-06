#!/usr/bin/env node
'use strict';
// Generates the DEV set: 200 labelled synthetic RFP evaluations with planted issues.
// Deterministic (seeded). Usage: node scripts/generate-dev.js [--check]
//   --check  regenerate in memory and exit 1 if data/dev.json differs (used by tests/CI).
const fs = require('fs');
const path = require('path');
const { makeRng, clamp, r4 } = require('./lib/rng');
const { trueFragile } = require('./lib/truth');

const PARAMS = {
  name: 'dev',
  seed: 20260101,
  count: 200,
  scale: { min: 1, max: 5 },
  evaluators: [3, 4],
  vendors: [4, 6],
  criteria: [5, 8],
  weightRange: [5, 30],
  vendorBase: [0.5, 0.75],
  criterionSpread: 0.15,          // sd of a vendor's per-criterion quality around its base
  evaluatorBiasSd: 0.04,          // lenient / harsh evaluators, fraction of span
  noiseSd: [0.07, 0.13],          // per-scenario scoring noise, fraction of span
  plantedCells: [0, 3],           // planted disagreement cells per scenario
  plantShift: [0.35, 0.6],        // one evaluator moved this far (fraction of span), towards the side with more room
  requirements: [1, 2],
  gateFailRate: 0.08,             // chance a vendor fails each mandatory pass/fail requirement
  knockoutScenarioRate: 0.6,      // chance the RFP has a minimum score on one criterion
  knockoutMinNorm: 0.5,           // minimum score at the middle of the scale (3 on 1-5)
  borderlineRate: 0.2,            // chance a vendor's quality on that criterion is drawn near the minimum
  borderlineRange: [0.3, 0.6],
  fragilityPoints: 10
};

function generate(P) {
  const rng = makeRng(P.seed);
  const span = P.scale.max - P.scale.min;
  const scenarios = [];
  for (let s = 0; s < P.count; s++) {
    const nE = rng.int(P.evaluators[0], P.evaluators[1]);
    const nV = rng.int(P.vendors[0], P.vendors[1]);
    const nC = rng.int(P.criteria[0], P.criteria[1]);
    const nR = rng.int(P.requirements[0], P.requirements[1]);
    const weights = Array.from({ length: nC }, () => rng.int(P.weightRange[0], P.weightRange[1]));
    const knock = rng.chance(P.knockoutScenarioRate) ? rng.int(0, nC - 1) : -1;
    const minScore = P.scale.min + P.knockoutMinNorm * span;

    // true quality 0..1
    const Q = [];
    for (let v = 0; v < nV; v++) {
      const base = rng.uniform(P.vendorBase[0], P.vendorBase[1]);
      Q.push(Array.from({ length: nC }, () => clamp(base + rng.normal(P.criterionSpread), 0.02, 0.98)));
      if (knock >= 0 && rng.chance(P.borderlineRate)) Q[v][knock] = rng.uniform(P.borderlineRange[0], P.borderlineRange[1]);
      Q[v] = Q[v].map(r4);
    }
    const bias = Array.from({ length: nE }, () => rng.normal(P.evaluatorBiasSd));
    const noise = rng.uniform(P.noiseSd[0], P.noiseSd[1]);
    const latent = [];   // continuous score before rounding, fraction of span
    for (let e = 0; e < nE; e++) {
      latent.push(Q.map((row) => row.map((q) => q + bias[e] + rng.normal(noise))));
    }
    // planted disagreements
    const nPlant = rng.int(P.plantedCells[0], P.plantedCells[1]);
    const planted = [];
    const used = new Set();
    while (planted.length < nPlant) {
      const v = rng.int(0, nV - 1), c = rng.int(0, nC - 1), e = rng.int(0, nE - 1);
      if (used.has(v + ':' + c)) continue;
      used.add(v + ':' + c);
      const mag = rng.uniform(P.plantShift[0], P.plantShift[1]);
      const dir = Q[v][c] >= 0.5 ? -1 : 1;
      latent[e][v][c] += dir * mag;
      planted.push({ vendor: v, criterion: c, evaluator: e });
    }
    const scores = latent.map((ev) => ev.map((row) => row.map((x) => Math.round(P.scale.min + span * clamp(x, 0, 1)))));
    const requirements = Array.from({ length: nR }, (_, i) => ({ name: 'Mandatory requirement ' + (i + 1) }));
    const compliance = Q.map(() => requirements.map(() => !rng.chance(P.gateFailRate)));

    const gateFail = [], knockFail = [];
    for (let v = 0; v < nV; v++) {
      if (compliance[v].some((x) => !x)) gateFail.push(v);
      if (knock >= 0 && Q[v][knock] < P.knockoutMinNorm) knockFail.push(v);
    }
    const elig = Q.map((_, v) => !gateFail.includes(v) && !knockFail.includes(v));
    const tf = trueFragile(Q, weights, elig, P.fragilityPoints);

    scenarios.push({
      id: P.name + '-' + String(s + 1).padStart(3, '0'),
      evaluation: {
        title: 'Synthetic RFP ' + (s + 1),
        scale: P.scale,
        criteria: weights.map((w, c) => (c === knock ? { name: 'C' + (c + 1), weight: w, minScore } : { name: 'C' + (c + 1), weight: w })),
        vendors: Q.map((_, v) => ({ name: 'V' + (v + 1) })),
        evaluators: bias.map((_, e) => ({ name: 'E' + (e + 1) })),
        requirements,
        compliance,
        scores
      },
      truth: { quality: Q, noiseSd: r4(noise), evaluatorBias: bias.map(r4), trueWinner: tf.winner },
      labels: {
        disagreement: planted,
        fragile: tf.fragile,
        gateFail,
        knockoutFail: knockFail
      }
    });
  }
  return scenarios;
}

function serialise(P, scenarios) {
  return '{\n"generator": "scripts/generate-dev.js",\n"params": ' + JSON.stringify(P) +
    ',\n"scenarios": [\n' + scenarios.map((s) => JSON.stringify(s)).join(',\n') + '\n]\n}\n';
}

if (require.main === module) {
  const out = path.join(__dirname, '..', 'data', 'dev.json');
  const text = serialise(PARAMS, generate(PARAMS));
  if (process.argv.includes('--check')) {
    const cur = fs.readFileSync(out, 'utf8').replace(/\r\n/g, '\n');
    if (cur !== text) { console.error('data/dev.json does not match the generator output'); process.exit(1); }
    console.log('data/dev.json reproduces exactly');
  } else {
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
