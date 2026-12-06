/*
 * BidScore engine - pure functions for weighted vendor evaluation.
 * Works in the browser (window.BidScore) and in Node (require('./src/engine.js')).
 * No dependencies, no DOM access, no randomness.
 *
 * Evaluation shape (all arrays are index-aligned):
 * {
 *   title: string,
 *   scale: { min: number, max: number },            // e.g. 1..5 or 0..10
 *   criteria: [{ name, weight, minScore? }],         // weight: any non-negative number, normalised to sum 1
 *                                                     // minScore: optional knockout - vendor is excluded if
 *                                                     // its mean score on this criterion is below minScore
 *   vendors: [{ name }],
 *   evaluators: [{ name }],
 *   requirements: [{ name }],                        // mandatory pass/fail gates
 *   compliance: [vendor][requirement] -> true | false | null   (null = not yet confirmed)
 *   scores: [evaluator][vendor][criterion] -> number | null    (null = not scored)
 * }
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BidScore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Thresholds tuned on the dev set only (see scripts/eval.js and eval/tuning.json).
  var DEFAULTS = Object.freeze({
    disagreementMethod: 'loo',     // 'range' | 'sd' | 'loo'
    disagreementThreshold: 0.45,   // fraction of the scale span
    fragilityPoints: 10            // winner is "fragile" if some criterion weight change <= this many points flips it
  });

  var EPS = 1e-9;

  function isNum(x) { return typeof x === 'number' && isFinite(x); }

  // ---------------------------------------------------------------- validation
  function validate(ev) {
    var errors = [];
    var warnings = [];
    if (!ev || typeof ev !== 'object') return { ok: false, errors: ['Evaluation must be an object.'], warnings: warnings };
    var s = ev.scale;
    if (!s || !isNum(s.min) || !isNum(s.max) || !(s.max > s.min)) errors.push('Scale must have numeric min < max.');
    ['criteria', 'vendors', 'evaluators'].forEach(function (k) {
      if (!Array.isArray(ev[k]) || ev[k].length === 0) errors.push('"' + k + '" must be a non-empty array.');
    });
    if (ev.requirements !== undefined && !Array.isArray(ev.requirements)) errors.push('"requirements" must be an array.');
    if (errors.length) return { ok: false, errors: errors, warnings: warnings };

    var nC = ev.criteria.length, nV = ev.vendors.length, nE = ev.evaluators.length;
    var reqs = ev.requirements || [];
    var wsum = 0;
    ev.criteria.forEach(function (c, i) {
      if (!c || typeof c.name !== 'string' || !c.name.trim()) errors.push('Criterion ' + (i + 1) + ' needs a name.');
      if (!c || !isNum(c.weight) || c.weight < 0) errors.push('Criterion ' + (i + 1) + ' weight must be a number >= 0.');
      else wsum += c.weight;
      if (c && c.minScore !== undefined && c.minScore !== null) {
        if (!isNum(c.minScore) || c.minScore < s.min || c.minScore > s.max)
          errors.push('Criterion ' + (i + 1) + ' minimum score must be within the scale (' + s.min + '-' + s.max + ').');
      }
    });
    if (errors.length === 0 && !(wsum > 0)) errors.push('At least one criterion must have a weight above 0.');
    ev.vendors.forEach(function (v, i) {
      if (!v || typeof v.name !== 'string' || !v.name.trim()) errors.push('Vendor ' + (i + 1) + ' needs a name.');
    });
    ev.evaluators.forEach(function (e, i) {
      if (!e || typeof e.name !== 'string' || !e.name.trim()) errors.push('Evaluator ' + (i + 1) + ' needs a name.');
    });
    reqs.forEach(function (r, i) {
      if (!r || typeof r.name !== 'string' || !r.name.trim()) errors.push('Requirement ' + (i + 1) + ' needs a name.');
    });
    if (!Array.isArray(ev.scores) || ev.scores.length !== nE) {
      errors.push('"scores" must have one entry per evaluator (' + nE + ').');
    } else {
      for (var e = 0; e < nE; e++) {
        if (!Array.isArray(ev.scores[e]) || ev.scores[e].length !== nV) { errors.push('Scores for evaluator ' + (e + 1) + ' must have one row per vendor (' + nV + ').'); continue; }
        for (var v = 0; v < nV; v++) {
          var row = ev.scores[e][v];
          if (!Array.isArray(row) || row.length !== nC) { errors.push('Scores for evaluator ' + (e + 1) + ', vendor ' + (v + 1) + ' must have one value per criterion (' + nC + ').'); continue; }
          for (var c = 0; c < nC; c++) {
            var x = row[c];
            if (x === null || x === undefined) continue;
            if (!isNum(x)) errors.push('Score at evaluator ' + (e + 1) + ', vendor ' + (v + 1) + ', criterion ' + (c + 1) + ' is not a number.');
            else if (x < s.min || x > s.max) errors.push('Score ' + x + ' at evaluator ' + (e + 1) + ', vendor ' + (v + 1) + ', criterion ' + (c + 1) + ' is outside the scale ' + s.min + '-' + s.max + '.');
          }
        }
      }
    }
    if (reqs.length) {
      if (!Array.isArray(ev.compliance) || ev.compliance.length !== nV) errors.push('"compliance" must have one row per vendor (' + nV + ').');
      else ev.compliance.forEach(function (row, v) {
        if (!Array.isArray(row) || row.length !== reqs.length) errors.push('Compliance for vendor ' + (v + 1) + ' must have one value per requirement (' + reqs.length + ').');
        else row.forEach(function (x, r) {
          if (x !== true && x !== false && x !== null && x !== undefined) errors.push('Compliance for vendor ' + (v + 1) + ', requirement ' + (r + 1) + ' must be true, false or null.');
        });
      });
    }
    if (errors.length === 0) {
      var missing = 0;
      for (var e2 = 0; e2 < nE; e2++) for (var v2 = 0; v2 < nV; v2++) for (var c2 = 0; c2 < nC; c2++) {
        var y = ev.scores[e2][v2][c2];
        if (y === null || y === undefined) missing++;
      }
      if (missing) warnings.push(missing + ' score(s) are blank; means use the evaluators who did score.');
    }
    return { ok: errors.length === 0, errors: errors, warnings: warnings };
  }

  function assertValid(ev) {
    var r = validate(ev);
    if (!r.ok) {
      var err = new Error('Invalid evaluation: ' + r.errors.join(' '));
      err.errors = r.errors;
      throw err;
    }
  }

  // ---------------------------------------------------------------- basics
  function normaliseWeights(weights) {
    var arr = weights.map(function (w) { return (w && typeof w === 'object') ? w.weight : w; });
    var sum = 0;
    arr.forEach(function (w) {
      if (!isNum(w) || w < 0) throw new Error('Weights must be numbers >= 0.');
      sum += w;
    });
    if (!(sum > 0)) throw new Error('Weights must not all be zero.');
    return arr.map(function (w) { return w / sum; });
  }

  // Mean raw score per vendor x criterion across evaluators who scored it (null if nobody did).
  function criterionMeans(ev) {
    var nV = ev.vendors.length, nC = ev.criteria.length;
    var out = [];
    for (var v = 0; v < nV; v++) {
      out.push([]);
      for (var c = 0; c < nC; c++) {
        var vals = cellScores(ev, v, c);
        out[v].push(vals.length ? mean(vals) : null);
      }
    }
    return out;
  }

  function cellScores(ev, v, c) {
    var vals = [];
    for (var e = 0; e < ev.evaluators.length; e++) {
      var x = ev.scores[e][v][c];
      if (isNum(x)) vals.push(x);
    }
    return vals;
  }

  function mean(a) { var s = 0; for (var i = 0; i < a.length; i++) s += a[i]; return s / a.length; }
  function sd(a) { // population standard deviation
    if (a.length < 2) return 0;
    var m = mean(a), s = 0;
    for (var i = 0; i < a.length; i++) s += (a[i] - m) * (a[i] - m);
    return Math.sqrt(s / a.length);
  }

  // Normalised (0..1) mean score matrix [vendor][criterion]; unscored cells count as the scale minimum (0).
  function normalisedMeans(ev) {
    var span = ev.scale.max - ev.scale.min;
    return criterionMeans(ev).map(function (row) {
      return row.map(function (m) { return m === null ? 0 : (m - ev.scale.min) / span; });
    });
  }

  function totalsFromMatrix(S, w) {
    return S.map(function (row) {
      var t = 0;
      for (var c = 0; c < row.length; c++) t += w[c] * row[c];
      return t;
    });
  }

  // ---------------------------------------------------------------- mandatory
  function mandatoryFailures(ev) {
    assertValid(ev);
    var means = criterionMeans(ev);
    var reqs = ev.requirements || [];
    var out = [];
    ev.vendors.forEach(function (vendor, v) {
      var reasons = [];
      reqs.forEach(function (r, i) {
        var x = ev.compliance[v][i];
        if (x === false) reasons.push({ type: 'requirement', index: i, name: r.name, detail: 'Fails mandatory requirement' });
        else if (x !== true) reasons.push({ type: 'requirement', index: i, name: r.name, detail: 'Mandatory requirement not confirmed' });
      });
      ev.criteria.forEach(function (c, i) {
        if (isNum(c.minScore)) {
          var m = means[v][i];
          if (m === null || m < c.minScore - EPS)
            reasons.push({ type: 'minScore', index: i, name: c.name, detail: 'Mean score ' + (m === null ? 'n/a' : round(m, 2)) + ' is below the minimum ' + c.minScore, mean: m, minScore: c.minScore });
        }
      });
      if (reasons.length) out.push({ vendor: v, name: vendor.name, reasons: reasons });
    });
    return out;
  }

  function eligibility(ev) {
    var fails = mandatoryFailures(ev);
    var elig = ev.vendors.map(function () { return true; });
    fails.forEach(function (f) { elig[f.vendor] = false; });
    return elig;
  }

  // ---------------------------------------------------------------- totals & ranking
  // Weighted total per vendor on a 0-100 scale. Optional weights override (raw or normalised array).
  function computeTotals(ev, weightsOverride) {
    assertValid(ev);
    var w = normaliseWeights(weightsOverride || ev.criteria);
    if (w.length !== ev.criteria.length) throw new Error('Weights override must have one value per criterion.');
    var S = normalisedMeans(ev);
    var span = ev.scale.max - ev.scale.min;
    var t = totalsFromMatrix(S, w);
    return ev.vendors.map(function (vendor, v) {
      return {
        vendor: v,
        name: vendor.name,
        total: t[v] * 100,                              // 0-100
        onScale: ev.scale.min + t[v] * span             // same number expressed on the scoring scale
      };
    });
  }

  // Ranks eligible vendors by total (ties share a rank, competition style 1,1,3).
  // Excluded vendors get rank null and are listed after eligible ones.
  function rankFromTotals(totals, elig) {
    var idx = totals.map(function (_, i) { return i; });
    idx.sort(function (a, b) {
      if (elig[a] !== elig[b]) return elig[a] ? -1 : 1;
      var d = totals[b] - totals[a];
      if (Math.abs(d) > EPS) return d;
      return a - b;
    });
    var ranks = totals.map(function () { return null; });
    var prev = null, prevRank = 0;
    idx.forEach(function (v, pos) {
      if (!elig[v]) return;
      if (prev !== null && Math.abs(totals[prev] - totals[v]) <= EPS) ranks[v] = prevRank;
      else { ranks[v] = pos + 1; prevRank = pos + 1; }
      prev = v;
    });
    var top = idx.filter(function (v) { return elig[v] && ranks[v] === 1; });
    var eligibleOrder = idx.filter(function (v) { return elig[v]; });
    var runnerUp = eligibleOrder.length > top.length ? eligibleOrder[top.length] : null;
    return {
      order: idx,
      ranks: ranks,
      winner: top.length === 1 ? top[0] : null,
      tied: top.length > 1 ? top : [],
      margin: (top.length === 1 && runnerUp !== null) ? totals[top[0]] - totals[runnerUp] : (top.length > 1 ? 0 : null),
      runnerUp: top.length === 1 ? runnerUp : null
    };
  }

  function rankVendors(ev, weightsOverride) {
    var totals = computeTotals(ev, weightsOverride);
    var fails = mandatoryFailures(ev);
    var elig = ev.vendors.map(function () { return true; });
    var reasons = ev.vendors.map(function () { return []; });
    fails.forEach(function (f) { elig[f.vendor] = false; reasons[f.vendor] = f.reasons; });
    var r = rankFromTotals(totals.map(function (t) { return t.total; }), elig);
    return {
      rows: r.order.map(function (v) {
        return { vendor: v, name: ev.vendors[v].name, total: totals[v].total, onScale: totals[v].onScale,
          rank: r.ranks[v], eligible: elig[v], reasons: reasons[v] };
      }),
      winner: r.winner,
      tied: r.tied,
      runnerUp: r.runnerUp,
      margin: r.margin,                      // points on the 0-100 scale
      eligibleCount: elig.filter(Boolean).length
    };
  }

  // ---------------------------------------------------------------- disagreement
  // Spread of one cell, as a fraction of the scale span.
  //  range: (max - min) / span
  //  sd:    population standard deviation / span
  //  loo:   largest |score - mean(other evaluators)| / span  ("leave one out" - how far the most
  //         extreme evaluator sits from the rest of the panel)
  function spread(vals, span, method) {
    if (vals.length < 2) return 0;
    if (method === 'range') return (Math.max.apply(null, vals) - Math.min.apply(null, vals)) / span;
    if (method === 'sd') return sd(vals) / span;
    if (method === 'loo') return looOutlier(vals).deviation / span;
    throw new Error('Unknown disagreement method: ' + method);
  }

  function looOutlier(vals) {
    var sum = 0; for (var i = 0; i < vals.length; i++) sum += vals[i];
    var best = -1, bestI = -1;
    for (var j = 0; j < vals.length; j++) {
      var others = (sum - vals[j]) / (vals.length - 1);
      var d = Math.abs(vals[j] - others);
      if (d > best + EPS) { best = d; bestI = j; }
    }
    return { index: bestI, deviation: best };
  }

  // Returns every vendor x criterion cell with its spread; flagged cells have spread >= threshold.
  function disagreements(ev, opts) {
    assertValid(ev);
    opts = opts || {};
    var method = opts.method || DEFAULTS.disagreementMethod;
    var threshold = isNum(opts.threshold) ? opts.threshold : DEFAULTS.disagreementThreshold;
    var span = ev.scale.max - ev.scale.min;
    var cells = [];
    for (var v = 0; v < ev.vendors.length; v++) {
      for (var c = 0; c < ev.criteria.length; c++) {
        var who = [], vals = [];
        for (var e = 0; e < ev.evaluators.length; e++) {
          var x = ev.scores[e][v][c];
          if (isNum(x)) { who.push(e); vals.push(x); }
        }
        var sp = spread(vals, span, method);
        var out = vals.length >= 2 ? looOutlier(vals) : { index: -1 };
        cells.push({
          vendor: v, criterion: c, n: vals.length,
          min: vals.length ? Math.min.apply(null, vals) : null,
          max: vals.length ? Math.max.apply(null, vals) : null,
          mean: vals.length ? mean(vals) : null,
          sd: vals.length ? sd(vals) : null,
          spread: sp,
          flagged: vals.length >= 2 && sp >= threshold - EPS,
          outlierEvaluator: out.index >= 0 ? who[out.index] : null
        });
      }
    }
    return { method: method, threshold: threshold, cells: cells, flagged: cells.filter(function (x) { return x.flagged; }) };
  }

  // ---------------------------------------------------------------- sensitivity
  // Weights after setting criterion c to x (0..1) and rescaling the others proportionally so the
  // total stays 1. If the others are all zero, the remainder is shared equally among them.
  function reweight(w, c, x) {
    var rest = 1 - w[c];
    var out = new Array(w.length);
    for (var k = 0; k < w.length; k++) {
      if (k === c) out[k] = x;
      else if (rest > EPS) out[k] = w[k] * (1 - x) / rest;
      else out[k] = (1 - x) / (w.length - 1);
    }
    return out;
  }

  // For each criterion: the smallest increase and the smallest decrease of its weight (in percentage
  // points of the normalised weight) at which another eligible vendor catches the current winner.
  // Exact: with proportional renormalisation every vendor's total is linear in the new weight x, so
  // each pairwise gap has a single root. Plus a +/-10 point table (or opts.step).
  function sensitivity(ev, opts) {
    assertValid(ev);
    opts = opts || {};
    var step = isNum(opts.step) ? opts.step : 10;
    var w = normaliseWeights(ev.criteria);
    var S = normalisedMeans(ev);
    var elig = eligibility(ev);
    var base = rankFromTotals(totalsFromMatrix(S, w), elig);
    var W = base.winner;
    var nC = w.length;
    var perCriterion = [];
    for (var c = 0; c < nC; c++) {
      var res = { criterion: c, name: ev.criteria[c].name, weight: w[c] * 100,
        up: null, down: null, table: {} };
      if (W !== null && nC > 1) {
        var rest = 1 - w[c];
        var A = [], B = [];
        for (var v = 0; v < S.length; v++) {
          var R = 0;
          for (var k = 0; k < nC; k++) if (k !== c) R += (rest > EPS ? w[k] / rest : 1 / (nC - 1)) * S[v][k];
          A.push(S[v][c]); B.push(R);           // total_v(x) = x*A + (1-x)*B
        }
        for (var j = 0; j < S.length; j++) {
          if (j === W || !elig[j]) continue;
          // gap(x) = total_W(x) - total_j(x) = b + x*(a - b)
          var a = A[W] - A[j], b = B[W] - B[j];
          var slope = a - b;
          if (Math.abs(slope) < 1e-15) continue;
          var x = b / (b - a);                    // root of gap(x)
          if (x < -EPS || x > 1 + EPS) continue;
          x = Math.min(1, Math.max(0, x));
          var delta = (x - w[c]) * 100;
          var cand = { delta: delta, newWeight: x * 100, newWinner: j, newWinnerName: ev.vendors[j].name };
          if (x > w[c] + EPS) { if (!res.up || delta < res.up.delta - EPS) res.up = cand; }
          else if (x < w[c] - EPS) { if (!res.down || delta > res.down.delta + EPS) res.down = cand; }
        }
      }
      [-step, step].forEach(function (d) {
        var x = Math.min(1, Math.max(0, w[c] + d / 100));
        var w2 = reweight(w, c, x);
        var r = rankFromTotals(totalsFromMatrix(S, w2), elig);
        res.table[d > 0 ? 'plus' : 'minus'] = {
          weight: x * 100, winner: r.winner, winnerName: r.winner === null ? null : ev.vendors[r.winner].name,
          tied: r.tied, margin: r.margin === null ? null : r.margin * 100, changed: r.winner !== W
        };
      });
      perCriterion.push(res);
    }
    var minFlip = null;
    perCriterion.forEach(function (p) {
      ['up', 'down'].forEach(function (dir) {
        if (p[dir] && (minFlip === null || Math.abs(p[dir].delta) < Math.abs(minFlip.delta) - EPS))
          minFlip = { criterion: p.criterion, name: p.name, direction: dir, delta: p[dir].delta, newWinner: p[dir].newWinner, newWinnerName: p[dir].newWinnerName };
      });
    });
    var fragPts = isNum(opts.fragilityPoints) ? opts.fragilityPoints : DEFAULTS.fragilityPoints;
    return {
      winner: W,
      winnerName: W === null ? null : ev.vendors[W].name,
      tied: base.tied,
      margin: base.margin === null ? null : base.margin * 100,   // points on the 0-100 scale
      step: step,
      criteria: perCriterion,
      minFlip: minFlip,                          // smallest single-criterion change that changes the winner
      fragile: W === null ? base.tied.length > 1 : (minFlip !== null && Math.abs(minFlip.delta) <= fragPts + EPS),
      fragilityPoints: fragPts
    };
  }

  // ---------------------------------------------------------------- CSV
  function csvCell(x) {
    if (x === null || x === undefined) return '';
    if (typeof x === 'number') return isFinite(x) ? String(x) : '';
    if (typeof x === 'boolean') return x ? 'TRUE' : 'FALSE';
    var s = String(x);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;      // stop spreadsheets treating text as a formula
    if (/[",\r\n]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  function toCSV(ev) {
    var rk = rankVendors(ev);
    var w = normaliseWeights(ev.criteria);
    var means = criterionMeans(ev);
    var lines = [];
    var row = function (cells) { lines.push(cells.map(csvCell).join(',')); };
    row(['BidScore recommendation', ev.title || '']);
    row(['Scale', ev.scale.min + ' to ' + ev.scale.max]);
    row(['Recommended vendor', rk.winner === null ? (rk.tied.length ? 'Tie: ' + rk.tied.map(function (v) { return ev.vendors[v].name; }).join(' / ') : 'None eligible') : ev.vendors[rk.winner].name]);
    row([]);
    row(['Rank', 'Vendor', 'Weighted total (0-100)', 'Eligible', 'Exclusion reasons'].concat(
      ev.criteria.map(function (c, i) { return c.name + ' mean (weight ' + round(w[i] * 100, 1) + '%)'; })));
    rk.rows.forEach(function (r) {
      row([r.rank === null ? 'Excluded' : r.rank, r.name, round(r.total, 2), r.eligible,
        r.reasons.map(function (x) { return x.name + ': ' + x.detail; }).join('; ')].concat(
        means[r.vendor].map(function (m) { return m === null ? null : round(m, 2); })));
    });
    row([]);
    row(['Evaluator', 'Vendor', 'Criterion', 'Score']);
    ev.evaluators.forEach(function (e, ei) {
      ev.vendors.forEach(function (v, vi) {
        ev.criteria.forEach(function (c, ci) { row([e.name, v.name, c.name, ev.scores[ei][vi][ci]]); });
      });
    });
    return lines.join('\r\n') + '\r\n';
  }

  function round(x, d) { var f = Math.pow(10, d); return Math.round(x * f) / f; }

  // Convenience: everything the UI needs in one call.
  function analyse(ev, opts) {
    opts = opts || {};
    return {
      validation: validate(ev),
      ranking: rankVendors(ev),
      totals: computeTotals(ev),
      failures: mandatoryFailures(ev),
      disagreement: disagreements(ev, opts.disagreement),
      sensitivity: sensitivity(ev, opts.sensitivity)
    };
  }

  return {
    DEFAULTS: DEFAULTS,
    validate: validate,
    normaliseWeights: normaliseWeights,
    criterionMeans: criterionMeans,
    normalisedMeans: normalisedMeans,
    computeTotals: computeTotals,
    rankVendors: rankVendors,
    mandatoryFailures: mandatoryFailures,
    disagreements: disagreements,
    reweight: reweight,
    sensitivity: sensitivity,
    toCSV: toCSV,
    csvCell: csvCell,
    analyse: analyse
  };
});
