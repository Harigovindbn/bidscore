#!/usr/bin/env node
'use strict';
// Breaks the frozen-threshold errors down to explain the known misses (written after the
// held-out run; does not change any frozen file or threshold).
//   node scripts/error-analysis.js         -> eval/error_analysis.json
//   node scripts/error-analysis.js --check -> exit 1 if the stored file does not reproduce
const fs = require('fs');
const path = require('path');
const B = require('../src/engine.js');
const ROOT = path.join(__dirname, '..');
const frozen = JSON.parse(fs.readFileSync(path.join(ROOT, 'eval/FROZEN.json'), 'utf8'));
const T = frozen.thresholds;
const r4 = (x) => Math.round(x * 10000) / 10000;
const pr = (o) => ({ tp: o.tp, fp: o.fp, fn: o.fn, precision: o.tp + o.fp ? r4(o.tp / (o.tp + o.fp)) : 0, recall: o.tp + o.fn ? r4(o.tp / (o.tp + o.fn)) : 0 });

function analyse(file) {
  const sc = JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8')).scenarios;
  const byNoise = {}, byPanel = {};
  const missedBySpread = { 'spread < 0.25': 0, 'spread 0.25-0.35': 0, 'spread 0.35-threshold': 0 };
  const fragMissFlip = { '10-15': 0, '15-25': 0, '>25': 0, none: 0 }, fragFAFlip = { '<5': 0, '5-10': 0 };
  let knockMiss = 0, knockMissClose = 0, knockFA = 0, knockFAClose = 0;
  for (const s of sc) {
    const ev = s.evaluation, span = ev.scale.max - ev.scale.min;
    const d = B.disagreements(ev, { method: T.disagreementMethod, threshold: T.disagreementThreshold });
    const nb = s.truth.noiseSd < 0.10 ? 'noise < 0.10' : s.truth.noiseSd < 0.14 ? 'noise 0.10-0.14' : 'noise >= 0.14';
    const pb = ev.evaluators.length + ' evaluators';
    byNoise[nb] = byNoise[nb] || { tp: 0, fp: 0, fn: 0 };
    byPanel[pb] = byPanel[pb] || { tp: 0, fp: 0, fn: 0 };
    const lab = new Set(s.labels.disagreement.map((p) => p.vendor + ':' + p.criterion));
    for (const c of d.cells) {
      const p = lab.has(c.vendor + ':' + c.criterion);
      const k = c.flagged && p ? 'tp' : c.flagged ? 'fp' : p ? 'fn' : null;
      if (!k) continue;
      byNoise[nb][k]++; byPanel[pb][k]++;
      if (k === 'fn') missedBySpread[c.spread < 0.25 ? 'spread < 0.25' : c.spread < 0.35 ? 'spread 0.25-0.35' : 'spread 0.35-threshold']++;
    }
    const sens = B.sensitivity(ev, { fragilityPoints: T.fragilityPoints });
    const flip = sens.minFlip ? Math.abs(sens.minFlip.delta) : null;
    if (s.labels.fragile && !sens.fragile) {
      if (flip === null) fragMissFlip.none++; else if (flip <= 15) fragMissFlip['10-15']++; else if (flip <= 25) fragMissFlip['15-25']++; else fragMissFlip['>25']++;
    }
    if (!s.labels.fragile && sens.fragile && flip !== null) fragFAFlip[flip < 5 ? '<5' : '5-10']++;
    const ki = ev.criteria.findIndex((c) => typeof c.minScore === 'number');
    if (ki >= 0) {
      const means = B.criterionMeans(ev);
      const ms = ev.criteria[ki].minScore;
      ev.vendors.forEach((_, v) => {
        const pred = means[v][ki] < ms, lab2 = s.labels.knockoutFail.includes(v);
        const trueScore = ev.scale.min + s.truth.quality[v][ki] * span;
        if (lab2 && !pred) { knockMiss++; if (ms - trueScore < 0.1 * span) knockMissClose++; }
        if (!lab2 && pred) { knockFA++; if (trueScore - ms < 0.1 * span) knockFAClose++; }
      });
    }
  }
  const sortObj = (o) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, pr(o[k])]));
  return {
    disagreementByNoise: sortObj(byNoise),
    disagreementByPanelSize: sortObj(byPanel),
    disagreementMissedByObservedSpread: missedBySpread,
    fragileMissedByObservedMinFlip: fragMissFlip,
    fragileFalseAlarmByObservedMinFlip: fragFAFlip,
    knockoutMissed: { total: knockMiss, trueScoreWithin10pctOfScaleBelowMinimum: knockMissClose },
    knockoutFalseAlarm: { total: knockFA, trueScoreWithin10pctOfScaleAboveMinimum: knockFAClose }
  };
}

const out = { note: 'Error breakdown with the frozen thresholds. noiseSd is the per-scenario scoring noise (fraction of the scale) known only to the generator.', thresholds: T, dev: analyse('data/dev.json'), holdout: analyse('data/holdout.json') };
const target = path.join(ROOT, 'eval/error_analysis.json');
const text = JSON.stringify(out, null, 2) + '\n';
if (process.argv.includes('--check')) {
  if (fs.readFileSync(target, 'utf8').replace(/\r\n/g, '\n') !== text) { console.error('eval/error_analysis.json does not reproduce'); process.exit(1); }
  console.log('eval/error_analysis.json reproduces exactly');
} else { fs.writeFileSync(target, text); console.log(text); }
