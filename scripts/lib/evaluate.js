'use strict';
// Scores the engine's three analytical flags against planted ground-truth labels.
const B = require('../../src/engine.js');

const r4 = (x) => Math.round(x * 10000) / 10000;

function prf(tp, fp, fn) {
  const p = tp + fp ? tp / (tp + fp) : 0;
  const r = tp + fn ? tp / (tp + fn) : 0;
  const f = p + r ? (2 * p * r) / (p + r) : 0;
  return { tp, fp, fn, precision: r4(p), recall: r4(r), f1: r4(f) };
}

// params: { disagreementMethod, disagreementThreshold, fragilityPoints }
function evaluate(scenarios, params, opts) {
  opts = opts || {};
  const keepErrors = opts.keepErrors === undefined ? 25 : opts.keepErrors;
  const d = { tp: 0, fp: 0, fn: 0, attributed: 0 };
  const f = { tp: 0, fp: 0, fn: 0, tn: 0 };
  const g = { tp: 0, fp: 0, fn: 0 };
  const k = { tp: 0, fp: 0, fn: 0 };
  const x = { tp: 0, fp: 0, fn: 0 };
  let winnerAgree = 0, winnerComparable = 0, cells = 0, vendors = 0;
  const errors = { disagreementMissed: [], disagreementFalseAlarm: [], fragileMissed: [], fragileFalseAlarm: [], knockoutMissed: [], knockoutFalseAlarm: [] };
  const push = (arr, item) => { if (arr.length < keepErrors) arr.push(item); };

  for (const s of scenarios) {
    const ev = s.evaluation;
    // (a) disagreement, cell level
    const dis = B.disagreements(ev, { method: params.disagreementMethod, threshold: params.disagreementThreshold });
    const truth = new Map(s.labels.disagreement.map((p) => [p.vendor + ':' + p.criterion, p]));
    cells += dis.cells.length;
    for (const c of dis.cells) {
      const key = c.vendor + ':' + c.criterion;
      const planted = truth.get(key);
      const scores = ev.scores.map((e) => e[c.vendor][c.criterion]);
      if (c.flagged && planted) { d.tp++; if (c.outlierEvaluator === planted.evaluator) d.attributed++; }
      else if (c.flagged) { d.fp++; push(errors.disagreementFalseAlarm, { id: s.id, vendor: c.vendor, criterion: c.criterion, scores, spread: r4(c.spread) }); }
      else if (planted) { d.fn++; push(errors.disagreementMissed, { id: s.id, vendor: c.vendor, criterion: c.criterion, plantedEvaluator: planted.evaluator, scores, spread: r4(c.spread), trueQuality: s.truth.quality[c.vendor][c.criterion] }); }
    }
    // (b) fragile winner, scenario level
    const sens = B.sensitivity(ev, { fragilityPoints: params.fragilityPoints });
    const pred = sens.fragile, lab = s.labels.fragile;
    if (pred && lab) f.tp++;
    else if (pred) { f.fp++; push(errors.fragileFalseAlarm, { id: s.id, minFlip: sens.minFlip && r4(sens.minFlip.delta), margin: sens.margin === null ? null : r4(sens.margin) }); }
    else if (lab) { f.fn++; push(errors.fragileMissed, { id: s.id, minFlip: sens.minFlip && r4(sens.minFlip.delta), margin: sens.margin === null ? null : r4(sens.margin) }); }
    else f.tn++;
    if (s.truth.trueWinner !== null && s.truth.trueWinner !== undefined) {
      winnerComparable++;
      if (sens.winner === s.truth.trueWinner) winnerAgree++;
    }
    // (c) mandatory failures, vendor level
    const fails = B.mandatoryFailures(ev);
    const gatePred = new Set(), knockPred = new Set();
    for (const fl of fails) for (const r of fl.reasons) (r.type === 'requirement' ? gatePred : knockPred).add(fl.vendor);
    const gateLab = new Set(s.labels.gateFail), knockLab = new Set(s.labels.knockoutFail);
    const knockIdx = ev.criteria.findIndex((c) => typeof c.minScore === 'number');
    for (let v = 0; v < ev.vendors.length; v++) {
      vendors++;
      const tally = (o, p, l) => { if (p && l) o.tp++; else if (p) o.fp++; else if (l) o.fn++; };
      tally(g, gatePred.has(v), gateLab.has(v));
      tally(k, knockPred.has(v), knockLab.has(v));
      tally(x, gatePred.has(v) || knockPred.has(v), gateLab.has(v) || knockLab.has(v));
      if (knockIdx >= 0 && knockPred.has(v) !== knockLab.has(v)) {
        const means = B.criterionMeans(ev);
        push(knockPred.has(v) ? errors.knockoutFalseAlarm : errors.knockoutMissed,
          { id: s.id, vendor: v, observedMean: r4(means[v][knockIdx]), minScore: ev.criteria[knockIdx].minScore,
            trueScore: r4(ev.scale.min + s.truth.quality[v][knockIdx] * (ev.scale.max - ev.scale.min)) });
      }
    }
  }
  return {
    params,
    scenarios: scenarios.length,
    disagreement: Object.assign({ unit: 'vendor x criterion cell', cells, planted: d.tp + d.fn },
      prf(d.tp, d.fp, d.fn), { outlierEvaluatorCorrect: d.tp ? r4(d.attributed / d.tp) : 0 }),
    fragileWinner: Object.assign({ unit: 'scenario', positives: f.tp + f.fn, tn: f.tn }, prf(f.tp, f.fp, f.fn),
      { accuracy: r4((f.tp + f.tn) / scenarios.length) }),
    mandatory: {
      unit: 'vendor', vendors,
      passFailRequirements: prf(g.tp, g.fp, g.fn),
      minimumScoreKnockouts: prf(k.tp, k.fp, k.fn),
      anyExclusion: prf(x.tp, x.fp, x.fn)
    },
    winnerMatchesTrueBest: { comparable: winnerComparable, agree: winnerAgree, rate: winnerComparable ? r4(winnerAgree / winnerComparable) : 0 },
    errors
  };
}

module.exports = { evaluate, prf };
