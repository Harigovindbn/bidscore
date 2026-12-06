#!/usr/bin/env node
'use strict';
// Evaluation runner.
//   node scripts/eval.js tune      grid-search thresholds on the DEV set only -> eval/tuning.json
//   node scripts/eval.js dev       score engine DEFAULTS on dev -> eval/dev_results.json
//   node scripts/eval.js holdout   ONE-TIME run on the held-out set -> eval/holdout_first_run.json
//                                  (refuses to overwrite an existing first run)
//   node scripts/eval.js check     recompute dev + holdout and compare with the stored JSON (exit 1 on mismatch)
const fs = require('fs');
const path = require('path');
const B = require('../src/engine.js');
const { evaluate } = require('./lib/evaluate');

const ROOT = path.join(__dirname, '..');
const load = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'));
const write = (f, obj) => fs.writeFileSync(path.join(ROOT, f), JSON.stringify(obj, null, 2) + '\n');
const defaults = () => ({ disagreementMethod: B.DEFAULTS.disagreementMethod, disagreementThreshold: B.DEFAULTS.disagreementThreshold, fragilityPoints: B.DEFAULTS.fragilityPoints });

function tune() {
  const dev = load('data/dev.json').scenarios;
  const grid = [];
  for (const method of ['range', 'sd', 'loo']) {
    for (let t = 0.1; t <= 0.8001; t += 0.025) {
      const thr = Math.round(t * 1000) / 1000;
      const r = evaluate(dev, { disagreementMethod: method, disagreementThreshold: thr, fragilityPoints: 10 }, { keepErrors: 0 });
      grid.push({ method, threshold: thr, precision: r.disagreement.precision, recall: r.disagreement.recall, f1: r.disagreement.f1 });
    }
  }
  grid.sort((a, b) => b.f1 - a.f1 || a.threshold - b.threshold);
  // Integer scores make F1 flat over a range of thresholds; take the middle grid point of the
  // best method's tied plateau (lower middle if even) rather than its edge.
  const plateau = grid.filter((g) => g.method === grid[0].method && g.f1 === grid[0].f1).sort((a, b) => a.threshold - b.threshold);
  const bestD = plateau[Math.floor((plateau.length - 1) / 2)];
  const fgrid = [];
  for (let p = 0; p <= 20.0001; p += 0.5) {
    const r = evaluate(dev, { disagreementMethod: bestD.method, disagreementThreshold: bestD.threshold, fragilityPoints: p }, { keepErrors: 0 });
    fgrid.push({ points: p, precision: r.fragileWinner.precision, recall: r.fragileWinner.recall, f1: r.fragileWinner.f1 });
  }
  // Keep the natural 10-point rule unless another threshold beats it by more than 0.01 F1.
  fgrid.sort((a, b) => b.f1 - a.f1 || Math.abs(a.points - 10) - Math.abs(b.points - 10));
  const ten = fgrid.find((g) => g.points === 10);
  if (fgrid[0].f1 - ten.f1 <= 0.01) fgrid.unshift(ten);
  const out = {
    note: 'Thresholds chosen on data/dev.json only. Disagreement: best F1 over method x threshold; on a flat F1 plateau the middle grid point is used. Fragility: flag threshold in points; 10 (the label definition) is kept unless another value beats it by more than 0.01 F1. The truth label always uses 10 points.',
    chosen: { disagreementMethod: bestD.method, disagreementThreshold: bestD.threshold, fragilityPoints: fgrid[0].points },
    bestFragilityByF1: fgrid.slice().sort((a, b) => b.f1 - a.f1)[0],
    disagreementTop10: grid.slice(0, 10),
    bestPerMethod: ['range', 'sd', 'loo'].map((m) => grid.find((g) => g.method === m)),
    fragilityGrid: fgrid.slice().sort((a, b) => a.points - b.points)
  };
  write('eval/tuning.json', out);
  console.log(JSON.stringify(out.chosen), 'disagreement F1', bestD.f1, 'fragility F1', fgrid[0].f1);
  console.log(out.bestPerMethod);
}

function runDev() {
  const r = evaluate(load('data/dev.json').scenarios, defaults());
  const out = Object.assign({ set: 'dev', data: 'data/dev.json' }, r);
  write('eval/dev_results.json', out);
  summary(out);
}

function runHoldout() {
  const target = path.join(ROOT, 'eval/holdout_first_run.json');
  if (fs.existsSync(target)) { console.error('eval/holdout_first_run.json already exists - the held-out set is run once only.'); process.exit(1); }
  const frozen = load('eval/FROZEN.json');
  const r = evaluate(load('data/holdout.json').scenarios, frozen.thresholds);
  const out = Object.assign({ set: 'holdout', data: 'data/holdout.json', frozenAt: frozen.frozenAt, ranAt: new Date().toISOString() }, r);
  write('eval/holdout_first_run.json', out);
  summary(out);
}

function strip(o) { const c = JSON.parse(JSON.stringify(o)); delete c.ranAt; delete c.frozenAt; return c; }

function check() {
  let ok = true;
  const dev = evaluate(load('data/dev.json').scenarios, defaults());
  const devStored = load('eval/dev_results.json');
  if (JSON.stringify(Object.assign({ set: 'dev', data: 'data/dev.json' }, dev)) !== JSON.stringify(devStored)) { console.error('dev results do not reproduce'); ok = false; }
  if (fs.existsSync(path.join(ROOT, 'eval/holdout_first_run.json'))) {
    const frozen = load('eval/FROZEN.json');
    const ho = evaluate(load('data/holdout.json').scenarios, frozen.thresholds);
    const stored = strip(load('eval/holdout_first_run.json'));
    if (JSON.stringify(Object.assign({ set: 'holdout', data: 'data/holdout.json' }, ho)) !== JSON.stringify(stored)) { console.error('holdout results do not reproduce'); ok = false; }
  }
  console.log(ok ? 'stored evaluation results reproduce exactly' : 'MISMATCH');
  if (!ok) process.exit(1);
}

function summary(r) {
  const m = r.mandatory;
  console.log(r.set, 'scenarios', r.scenarios);
  console.log(' disagreement  P', r.disagreement.precision, 'R', r.disagreement.recall, 'F1', r.disagreement.f1, 'attr', r.disagreement.outlierEvaluatorCorrect);
  console.log(' fragile       P', r.fragileWinner.precision, 'R', r.fragileWinner.recall, 'F1', r.fragileWinner.f1, 'acc', r.fragileWinner.accuracy);
  console.log(' gates         P', m.passFailRequirements.precision, 'R', m.passFailRequirements.recall, 'F1', m.passFailRequirements.f1);
  console.log(' knockouts     P', m.minimumScoreKnockouts.precision, 'R', m.minimumScoreKnockouts.recall, 'F1', m.minimumScoreKnockouts.f1);
  console.log(' any exclusion P', m.anyExclusion.precision, 'R', m.anyExclusion.recall, 'F1', m.anyExclusion.f1);
  console.log(' winner = true best', r.winnerMatchesTrueBest);
}

const cmd = process.argv[2];
if (cmd === 'tune') tune();
else if (cmd === 'dev') runDev();
else if (cmd === 'holdout') runHoldout();
else if (cmd === 'check') check();
else { console.error('usage: node scripts/eval.js tune|dev|holdout|check'); process.exit(2); }
