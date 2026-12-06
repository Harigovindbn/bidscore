/* BidScore UI. Plain JavaScript, no dependencies. All maths lives in src/engine.js. */
(function () {
  'use strict';
  var B = window.BidScore;
  var STORE_KEY = 'bidscore.evaluation.v1';
  var state = {
    ev: null,
    activeEvaluator: 0,
    disMethod: B.DEFAULTS.disagreementMethod,
    disThreshold: B.DEFAULTS.disagreementThreshold,
    wiCriterion: 0,
    wiWeight: null
  };

  var $ = function (id) { return document.getElementById(id); };
  function esc(s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmt(x, d) { return x === null || x === undefined || !isFinite(x) ? '-' : Number(x).toFixed(d === undefined ? 1 : d); }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function pct(x) { return fmt(x, 1) + '%'; }
  function signed(x) { return (x > 0 ? '+' : x < 0 ? '−' : '') + fmt(Math.abs(x), 1); }

  // ------------------------------------------------------------ persistence
  function save() {
    try { window.localStorage.setItem(STORE_KEY, JSON.stringify(state.ev)); } catch (e) { /* storage unavailable: fine */ }
  }
  function loadStored() {
    try {
      var raw = window.localStorage.getItem(STORE_KEY);
      if (!raw) return null;
      var ev = JSON.parse(raw);
      return B.validate(ev).ok ? ev : null;
    } catch (e) { return null; }
  }

  function blankEvaluation() {
    return {
      title: 'New vendor evaluation',
      scale: { min: 1, max: 5 },
      criteria: [{ name: 'Functional fit', weight: 40 }, { name: 'Cost', weight: 30 }, { name: 'Support', weight: 30 }],
      vendors: [{ name: 'Vendor A' }, { name: 'Vendor B' }],
      evaluators: [{ name: 'Evaluator 1' }, { name: 'Evaluator 2' }],
      requirements: [],
      compliance: [[], []],
      scores: [[[null, null, null], [null, null, null]], [[null, null, null], [null, null, null]]]
    };
  }

  function setEvaluation(ev) {
    if (!ev.requirements) ev.requirements = [];
    if (!ev.compliance) ev.compliance = ev.vendors.map(function () { return ev.requirements.map(function () { return null; }); });
    state.ev = ev;
    state.activeEvaluator = 0;
    state.wiCriterion = 0;
    state.wiWeight = null;
    renderAll();
    save();
  }

  // ------------------------------------------------------------ messages
  function message(kind, html) {
    $('messages').innerHTML = html ? '<div class="msg ' + kind + '">' + html + '</div>' : '';
  }

  // ------------------------------------------------------------ rendering
  function renderAll() {
    $('evTitle').value = state.ev.title || '';
    var sc = state.ev.scale.min + '-' + state.ev.scale.max;
    var sel = $('evScale');
    if (![].some.call(sel.options, function (o) { return o.value === sc; })) {
      var o = document.createElement('option'); o.value = sc; o.textContent = state.ev.scale.min + ' to ' + state.ev.scale.max; sel.appendChild(o);
    }
    sel.value = sc;
    $('disMethod').value = state.disMethod;
    $('disThreshold').value = state.disThreshold;
    renderEditors();
    renderResults();
  }

  function renderEditors() {
    renderCriteria();
    renderRequirements();
    renderNames();
    renderScores();
  }

  function renderCriteria() {
    var ev = state.ev;
    var total = ev.criteria.reduce(function (a, c) { return a + (isFinite(c.weight) && c.weight > 0 ? c.weight : 0); }, 0);
    var h = '<thead><tr><th>Criterion</th><th class="num">Weight</th><th class="num">Share</th><th class="num">Min score (optional)</th><th></th></tr></thead><tbody>';
    ev.criteria.forEach(function (c, i) {
      h += '<tr><td><input type="text" class="w-name" data-k="crit-name" data-i="' + i + '" value="' + esc(c.name) + '" aria-label="Criterion name"></td>' +
        '<td class="num"><input type="number" min="0" step="1" class="w-num" data-k="crit-weight" data-i="' + i + '" value="' + esc(c.weight) + '" aria-label="Weight for ' + esc(c.name) + '"></td>' +
        '<td class="num share" data-share="' + i + '">' + (total > 0 ? pct(100 * (c.weight > 0 ? c.weight : 0) / total) : '-') + '</td>' +
        '<td class="num"><input type="number" step="0.5" min="' + ev.scale.min + '" max="' + ev.scale.max + '" class="w-num" data-k="crit-min" data-i="' + i + '" value="' + (c.minScore === undefined || c.minScore === null ? '' : esc(c.minScore)) + '" placeholder="none" aria-label="Minimum score for ' + esc(c.name) + '"></td>' +
        '<td><button type="button" class="icon" data-action="del-criterion" data-i="' + i + '" aria-label="Remove ' + esc(c.name) + '"' + (ev.criteria.length < 2 ? ' disabled' : '') + '>&times;</button></td></tr>';
    });
    $('critTable').innerHTML = h + '</tbody>';
  }

  function updateShares() {
    var ev = state.ev;
    var total = ev.criteria.reduce(function (a, c) { return a + (isFinite(c.weight) && c.weight > 0 ? c.weight : 0); }, 0);
    ev.criteria.forEach(function (c, i) {
      var cell = document.querySelector('[data-share="' + i + '"]');
      if (cell) cell.textContent = total > 0 ? pct(100 * (c.weight > 0 ? c.weight : 0) / total) : '-';
    });
  }

  function renderRequirements() {
    var ev = state.ev;
    if (!ev.requirements.length) {
      $('reqTable').innerHTML = '<tbody><tr><td class="muted">No mandatory requirements yet.</td></tr></tbody>';
      return;
    }
    var h = '<thead><tr><th>Requirement</th>' + ev.vendors.map(function (v) { return '<th>' + esc(v.name) + '</th>'; }).join('') + '<th></th></tr></thead><tbody>';
    ev.requirements.forEach(function (r, i) {
      h += '<tr><td><input type="text" class="w-name" data-k="req-name" data-i="' + i + '" value="' + esc(r.name) + '" aria-label="Requirement name"></td>';
      ev.vendors.forEach(function (v, vi) {
        var x = ev.compliance[vi][i];
        var val = x === true ? 'pass' : x === false ? 'fail' : 'unknown';
        h += '<td><select class="comp ' + val + '" data-k="comp" data-v="' + vi + '" data-i="' + i + '" aria-label="' + esc(v.name) + ': ' + esc(r.name) + '">' +
          '<option value="pass"' + (val === 'pass' ? ' selected' : '') + '>Pass</option>' +
          '<option value="fail"' + (val === 'fail' ? ' selected' : '') + '>Fail</option>' +
          '<option value="unknown"' + (val === 'unknown' ? ' selected' : '') + '>Unconfirmed</option></select></td>';
      });
      h += '<td><button type="button" class="icon" data-action="del-requirement" data-i="' + i + '" aria-label="Remove requirement">&times;</button></td></tr>';
    });
    $('reqTable').innerHTML = h + '</tbody>';
  }

  function renderNames() {
    var ev = state.ev;
    var item = function (kind, x, i, n) {
      return '<li><input type="text" data-k="' + kind + '-name" data-i="' + i + '" value="' + esc(x.name) + '" aria-label="' + kind + ' name">' +
        '<button type="button" class="icon" data-action="del-' + kind + '" data-i="' + i + '" aria-label="Remove ' + esc(x.name) + '"' + (n < 2 ? ' disabled' : '') + '>&times;</button></li>';
    };
    $('vendorList').innerHTML = ev.vendors.map(function (v, i) { return item('vendor', v, i, ev.vendors.length); }).join('');
    $('evaluatorList').innerHTML = ev.evaluators.map(function (v, i) { return item('evaluator', v, i, ev.evaluators.length); }).join('');
  }

  function renderScores() {
    var ev = state.ev;
    if (state.activeEvaluator >= ev.evaluators.length) state.activeEvaluator = 0;
    $('evalTabs').innerHTML = ev.evaluators.map(function (e, i) {
      return '<button type="button" role="tab" aria-selected="' + (i === state.activeEvaluator) + '" data-action="tab" data-i="' + i + '">' + esc(e.name) + '</button>';
    }).join('');
    var E = state.activeEvaluator;
    var h = '<thead><tr><th>Vendor</th>' + ev.criteria.map(function (c) { return '<th class="num">' + esc(c.name) + '</th>'; }).join('') + '</tr></thead><tbody>';
    ev.vendors.forEach(function (v, vi) {
      h += '<tr><th scope="row">' + esc(v.name) + '</th>';
      ev.criteria.forEach(function (c, ci) {
        var x = ev.scores[E][vi][ci];
        h += '<td class="num"><input type="number" class="w-score" inputmode="decimal" step="any" min="' + ev.scale.min + '" max="' + ev.scale.max + '" data-k="score" data-v="' + vi + '" data-c="' + ci + '" value="' + (x === null || x === undefined ? '' : esc(x)) + '" aria-label="' + esc(v.name) + ', ' + esc(c.name) + '"></td>';
      });
      h += '</tr>';
    });
    $('scoreTable').innerHTML = h + '</tbody>';
  }

  // ------------------------------------------------------------ results
  var lastAnalysis = null;

  function renderResults() {
    var ev = state.ev;
    var v = B.validate(ev);
    if (!v.ok) {
      lastAnalysis = null;
      message('error', '<strong>Fix these to see results:</strong><ul>' + v.errors.slice(0, 8).map(function (e) { return '<li>' + esc(e) + '</li>'; }).join('') + '</ul>');
      ['summary', 'rankingTable', 'sensTable', 'disTable', 'disList', 'wiResult'].forEach(function (id) { $(id).innerHTML = ''; });
      return;
    }
    message('warn', v.warnings.length ? esc(v.warnings.join(' ')) : '');
    var a = B.analyse(ev, { disagreement: { method: state.disMethod, threshold: state.disThreshold } });
    lastAnalysis = a;
    renderSummary(a);
    renderRanking(a);
    renderSensitivity(a);
    renderWhatIf();
    renderDisagreement(a);
    renderPrintMeta();
    renderAppendix();
  }

  function renderSummary(a) {
    var ev = state.ev, r = a.ranking, s = a.sensitivity;
    var winnerHtml;
    if (r.winner !== null) {
      var w = r.rows[0];
      winnerHtml = '<div class="big">' + esc(w.name) + '</div><div class="sub">' + fmt(w.total) + ' / 100' +
        (r.margin !== null ? ' &middot; leads by ' + fmt(r.margin, r.margin < 1 ? 2 : 1) + ' pts' : ' &middot; only eligible vendor') + '</div>';
    } else if (r.tied.length) {
      winnerHtml = '<div class="big">Tie</div><div class="sub">' + r.tied.map(function (i) { return esc(ev.vendors[i].name); }).join(' &amp; ') + '</div>';
    } else {
      winnerHtml = '<div class="big">None</div><div class="sub">No vendor meets every mandatory requirement</div>';
    }
    var robust;
    if (s.winner === null) robust = '<div class="big">' + (s.tied.length ? 'Fragile' : 'n/a') + '</div><div class="sub">' + (s.tied.length ? 'Leaders are tied' : 'No eligible winner') + '</div>';
    else if (!s.minFlip) robust = '<div class="big ok">Robust</div><div class="sub">No single weight change makes another vendor win</div>';
    else robust = '<div class="big ' + (s.fragile ? 'bad' : 'ok') + '">' + (s.fragile ? 'Fragile' : 'Robust') + '</div><div class="sub">' +
      esc(s.minFlip.name) + ' ' + signed(s.minFlip.delta) + ' pts &rarr; ' + esc(s.minFlip.newWinnerName) + ' ties</div>';
    var excl = r.rows.filter(function (x) { return !x.eligible; });
    var exclHtml = '<div class="big ' + (excl.length ? 'bad' : 'ok') + '">' + excl.length + '</div><div class="sub">' +
      (excl.length ? excl.map(function (x) { return esc(x.name); }).join(', ') : 'All vendors meet mandatory requirements') + '</div>';
    var nf = a.disagreement.flagged.length;
    var disHtml = '<div class="big ' + (nf ? 'warn' : 'ok') + '">' + nf + '</div><div class="sub">' +
      (nf ? 'cell' + (nf > 1 ? 's' : '') + ' where evaluators disagree' : 'No major evaluator disagreements') + '</div>';
    $('summary').innerHTML =
      '<div class="tile"><div class="label">Recommended vendor</div>' + winnerHtml + '</div>' +
      '<div class="tile"><div class="label">Decision robustness (&le;' + fmt(s.fragilityPoints, 0) + ' pts)</div>' + robust + '</div>' +
      '<div class="tile"><div class="label">Excluded (mandatory)</div>' + exclHtml + '</div>' +
      '<div class="tile"><div class="label">Disagreements</div>' + disHtml + '</div>';
  }

  function renderRanking(a) {
    var h = '<thead><tr><th class="num">Rank</th><th>Vendor</th><th class="bar-col">Weighted total (0-100)</th><th>Status</th></tr></thead><tbody>';
    a.ranking.rows.forEach(function (r) {
      var status = r.eligible ? '<span class="pill ok">Eligible</span>' :
        '<span class="pill bad">Excluded</span> <span class="reason">' + r.reasons.map(function (x) { return esc(x.name) + ': ' + esc(x.detail); }).join('; ') + '</span>';
      h += '<tr class="' + (r.eligible ? '' : 'excluded') + (r.rank === 1 ? ' top' : '') + '"><td class="num">' + (r.rank === null ? '&ndash;' : r.rank) + '</td>' +
        '<td>' + esc(r.name) + '</td>' +
        '<td class="bar-col"><div class="bar"><span style="width:' + Math.max(0, Math.min(100, r.total)).toFixed(1) + '%"></span></div><span class="bar-val">' + fmt(r.total) + '</span></td>' +
        '<td>' + status + '</td></tr>';
    });
    $('rankingTable').innerHTML = h + '</tbody>';
  }

  function flipText(f) {
    if (!f) return '<span class="muted">never</span>';
    return '<span class="' + (Math.abs(f.delta) <= B.DEFAULTS.fragilityPoints ? 'flip-near' : '') + '">' + signed(f.delta) + ' pts</span> <span class="muted">(to ' + pct(f.newWeight) + ') &rarr; ' + esc(f.newWinnerName) + '</span>';
  }
  function tableText(t) {
    if (t.winner === null) return t.tied.length ? '<span class="flip-near">Tie</span>' : '-';
    return (t.changed ? '<span class="flip-near">' + esc(t.winnerName) + '</span>' : esc(t.winnerName)) +
      (t.margin !== null ? ' <span class="muted">by ' + fmt(t.margin, t.margin < 1 ? 2 : 1) + '</span>' : '');
  }

  function renderSensitivity(a) {
    var s = a.sensitivity;
    if (s.winner === null) {
      $('sensTable').innerHTML = '<tbody><tr><td class="muted">' + (s.tied.length ? 'The leaders are tied, so any weight change decides the winner.' : 'No eligible vendor to test.') + '</td></tr></tbody>';
      return;
    }
    var h = '<thead><tr><th>Criterion</th><th class="num">Weight</th><th>Winner changes if raised by</th><th>&hellip; or lowered by</th><th>Leader at &minus;10 pts</th><th>Leader at +10 pts</th></tr></thead><tbody>';
    s.criteria.forEach(function (p) {
      h += '<tr' + (s.minFlip && s.minFlip.criterion === p.criterion ? ' class="hot"' : '') + '><td>' + esc(p.name) + '</td><td class="num">' + pct(p.weight) + '</td>' +
        '<td>' + flipText(p.up) + '</td><td>' + flipText(p.down) + '</td>' +
        '<td>' + tableText(p.table.minus) + '</td><td>' + tableText(p.table.plus) + '</td></tr>';
    });
    $('sensTable').innerHTML = h + '</tbody>';
  }

  function renderWhatIf() {
    var ev = state.ev;
    var sel = $('wiCriterion');
    if (state.wiCriterion >= ev.criteria.length) { state.wiCriterion = 0; state.wiWeight = null; }
    sel.innerHTML = ev.criteria.map(function (c, i) { return '<option value="' + i + '"' + (i === state.wiCriterion ? ' selected' : '') + '>' + esc(c.name) + '</option>'; }).join('');
    var w = B.normaliseWeights(ev.criteria);
    var base = w[state.wiCriterion] * 100;
    if (state.wiWeight === null) state.wiWeight = Math.round(base * 2) / 2;
    $('wiWeight').value = state.wiWeight;
    $('wiWeightOut').textContent = pct(state.wiWeight) + ' (now ' + pct(base) + ')';
    var w2 = B.reweight(w, state.wiCriterion, state.wiWeight / 100);
    var r = B.rankVendors(ev, w2);
    var now = lastAnalysis.ranking;
    var lead = r.winner !== null ? esc(ev.vendors[r.winner].name) : (r.tied.length ? 'Tie' : 'None');
    var changed = r.winner !== now.winner;
    var h = '<p class="' + (changed ? 'changed' : '') + '">Leader: <strong>' + lead + '</strong>' + (changed ? ' (changed)' : ' (unchanged)') + '</p><ol class="mini-rank">';
    r.rows.filter(function (x) { return x.eligible; }).forEach(function (x) {
      h += '<li><span>' + esc(x.name) + '</span><span class="num">' + fmt(x.total) + '</span></li>';
    });
    $('wiResult').innerHTML = h + '</ol>';
  }

  function heatColor(spread, threshold) {
    var t = Math.min(1, spread / Math.max(threshold, 0.01));
    if (spread >= threshold) return 'background:var(--flag-bg);';
    var alpha = (0.06 + 0.32 * t).toFixed(2);
    return 'background:rgba(217,119,6,' + alpha + ');';
  }

  function renderDisagreement(a) {
    var ev = state.ev, d = a.disagreement;
    $('disThresholdOut').textContent = Math.round(state.disThreshold * 100) + '%';
    var cell = function (v, c) { return d.cells[v * ev.criteria.length + c]; };
    var h = '<thead><tr><th>Vendor</th>' + ev.criteria.map(function (c) { return '<th class="num">' + esc(c.name) + '</th>'; }).join('') + '</tr></thead><tbody>';
    ev.vendors.forEach(function (v, vi) {
      h += '<tr><th scope="row">' + esc(v.name) + '</th>';
      ev.criteria.forEach(function (c, ci) {
        var x = cell(vi, ci);
        var title = x.n ? 'Scores ' + x.min + ' to ' + x.max + ', mean ' + fmt(x.mean, 2) + ', spread ' + Math.round(x.spread * 100) + '%' : 'Not scored';
        h += '<td class="num' + (x.flagged ? ' flagged' : '') + '" style="' + heatColor(x.spread, d.threshold) + '" title="' + esc(title) + '">' +
          '<span class="cell-mean">' + fmt(x.mean, 2) + '</span><span class="cell-spread">' + (x.n > 1 ? x.min + '&ndash;' + x.max : '') + '</span></td>';
      });
      h += '</tr>';
    });
    $('disTable').innerHTML = h + '</tbody>';
    $('disList').innerHTML = d.flagged.map(function (x) {
      var who = ev.evaluators[x.outlierEvaluator].name;
      var score = ev.scores[x.outlierEvaluator][x.vendor][x.criterion];
      var others = ev.evaluators.map(function (e, ei) { return ei === x.outlierEvaluator ? null : ev.scores[ei][x.vendor][x.criterion]; })
        .filter(function (y) { return typeof y === 'number'; });
      return '<li><strong>' + esc(ev.vendors[x.vendor].name) + ' &middot; ' + esc(ev.criteria[x.criterion].name) + '</strong>: ' +
        esc(who) + ' gave ' + esc(score) + ' while the others gave ' + esc(others.join(', ')) + ' (spread ' + Math.round(x.spread * 100) + '% of the scale).</li>';
    }).join('');
  }

  function renderPrintMeta() {
    var d = new Date();
    $('printMeta').textContent = 'Recommendation pack generated ' + d.toISOString().slice(0, 10) + ' by BidScore. Scale ' + state.ev.scale.min + '-' + state.ev.scale.max + '; ' +
      state.ev.vendors.length + ' vendors, ' + state.ev.evaluators.length + ' evaluators, ' + state.ev.criteria.length + ' criteria.';
  }

  function renderAppendix() {
    var ev = state.ev;
    var w = B.normaliseWeights(ev.criteria);
    var h = '<div class="card"><h2>Criteria and weights</h2><table class="data"><thead><tr><th>Criterion</th><th class="num">Weight</th><th class="num">Minimum score</th></tr></thead><tbody>' +
      ev.criteria.map(function (c, i) { return '<tr><td>' + esc(c.name) + '</td><td class="num">' + pct(w[i] * 100) + '</td><td class="num">' + (typeof c.minScore === 'number' ? esc(c.minScore) : '-') + '</td></tr>'; }).join('') + '</tbody></table></div>';
    if (ev.requirements.length) {
      h += '<div class="card"><h2>Mandatory requirements</h2><table class="data"><thead><tr><th>Requirement</th>' + ev.vendors.map(function (v) { return '<th>' + esc(v.name) + '</th>'; }).join('') + '</tr></thead><tbody>' +
        ev.requirements.map(function (r, i) {
          return '<tr><td>' + esc(r.name) + '</td>' + ev.vendors.map(function (v, vi) { var x = ev.compliance[vi][i]; return '<td>' + (x === true ? 'Pass' : x === false ? '<strong>Fail</strong>' : 'Unconfirmed') + '</td>'; }).join('') + '</tr>';
        }).join('') + '</tbody></table></div>';
    }
    h += '<div class="card"><h2>Scores by evaluator</h2>';
    ev.evaluators.forEach(function (e, ei) {
      h += '<div class="print-block"><h3>' + esc(e.name) + '</h3><table class="data"><thead><tr><th>Vendor</th>' + ev.criteria.map(function (c) { return '<th class="num">' + esc(c.name) + '</th>'; }).join('') + '</tr></thead><tbody>' +
        ev.vendors.map(function (v, vi) { return '<tr><td>' + esc(v.name) + '</td>' + ev.criteria.map(function (c, ci) { var x = ev.scores[ei][vi][ci]; return '<td class="num">' + (x === null || x === undefined ? '-' : esc(x)) + '</td>'; }).join('') + '</tr>'; }).join('') +
        '</tbody></table></div>';
    });
    $('appendix').innerHTML = h + '</div>';
  }

  // ------------------------------------------------------------ structural edits
  function addCriterion() {
    var ev = state.ev;
    ev.criteria.push({ name: 'New criterion', weight: 10 });
    ev.scores.forEach(function (e) { e.forEach(function (row) { row.push(null); }); });
  }
  function delCriterion(i) {
    var ev = state.ev;
    ev.criteria.splice(i, 1);
    ev.scores.forEach(function (e) { e.forEach(function (row) { row.splice(i, 1); }); });
  }
  function addVendor() {
    var ev = state.ev;
    ev.vendors.push({ name: 'Vendor ' + (ev.vendors.length + 1) });
    ev.compliance.push(ev.requirements.map(function () { return null; }));
    ev.scores.forEach(function (e) { e.push(ev.criteria.map(function () { return null; })); });
  }
  function delVendor(i) {
    var ev = state.ev;
    ev.vendors.splice(i, 1);
    ev.compliance.splice(i, 1);
    ev.scores.forEach(function (e) { e.splice(i, 1); });
  }
  function addEvaluator() {
    var ev = state.ev;
    ev.evaluators.push({ name: 'Evaluator ' + (ev.evaluators.length + 1) });
    ev.scores.push(ev.vendors.map(function () { return ev.criteria.map(function () { return null; }); }));
    state.activeEvaluator = ev.evaluators.length - 1;
  }
  function delEvaluator(i) {
    var ev = state.ev;
    ev.evaluators.splice(i, 1);
    ev.scores.splice(i, 1);
  }
  function addRequirement() {
    var ev = state.ev;
    ev.requirements.push({ name: 'New mandatory requirement' });
    ev.compliance.forEach(function (row) { row.push(null); });
  }
  function delRequirement(i) {
    var ev = state.ev;
    ev.requirements.splice(i, 1);
    ev.compliance.forEach(function (row) { row.splice(i, 1); });
  }

  function rescale(newMin, newMax) {
    var ev = state.ev, oMin = ev.scale.min, oSpan = ev.scale.max - ev.scale.min, nSpan = newMax - newMin;
    var map = function (x) { return Math.round((newMin + (x - oMin) / oSpan * nSpan) * 100) / 100; };
    ev.scores.forEach(function (e) { e.forEach(function (row) { row.forEach(function (x, i) { if (typeof x === 'number') row[i] = map(x); }); }); });
    ev.criteria.forEach(function (c) { if (typeof c.minScore === 'number') c.minScore = map(c.minScore); });
    ev.scale = { min: newMin, max: newMax };
  }

  // ------------------------------------------------------------ downloads
  function download(name, text, type) {
    var blob = new Blob([text], { type: type });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }
  function slug() {
    return (state.ev.title || 'evaluation').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'evaluation';
  }

  // ------------------------------------------------------------ events
  document.addEventListener('click', function (e) {
    var t = e.target.closest('[data-action]');
    if (!t) return;
    var i = Number(t.getAttribute('data-i'));
    var act = t.getAttribute('data-action');
    var structural = true;
    switch (act) {
      case 'sample': setEvaluation(clone(window.BIDSCORE_SAMPLE)); message('ok', 'Sample RFP loaded.'); return;
      case 'blank': setEvaluation(blankEvaluation()); return;
      case 'export-json': download(slug() + '.bidscore.json', JSON.stringify(state.ev, null, 2) + '\n', 'application/json'); return;
      case 'export-csv':
        if (!B.validate(state.ev).ok) { message('error', 'Fix the highlighted problems before exporting CSV.'); return; }
        download(slug() + '-scores.csv', '﻿' + B.toCSV(state.ev), 'text/csv;charset=utf-8'); return;
      case 'print': window.print(); return;
      case 'tab': state.activeEvaluator = i; renderScores(); return;
      case 'add-criterion': addCriterion(); break;
      case 'del-criterion': delCriterion(i); break;
      case 'add-vendor': addVendor(); break;
      case 'del-vendor': delVendor(i); break;
      case 'add-evaluator': addEvaluator(); break;
      case 'del-evaluator': delEvaluator(i); break;
      case 'add-requirement': addRequirement(); break;
      case 'del-requirement': delRequirement(i); break;
      default: structural = false;
    }
    if (structural) { state.wiWeight = null; renderEditors(); renderResults(); save(); }
  });

  function num(v) { return v === '' ? null : Number(v); }

  document.addEventListener('input', function (e) {
    var t = e.target, k = t.getAttribute('data-k');
    if (!k) return;
    var ev = state.ev, i = Number(t.getAttribute('data-i'));
    var refreshNames = false;
    switch (k) {
      case 'crit-name': ev.criteria[i].name = t.value; refreshNames = true; break;
      case 'crit-weight': ev.criteria[i].weight = num(t.value) === null ? 0 : num(t.value); updateShares(); state.wiWeight = null; break;
      case 'crit-min': if (t.value === '') delete ev.criteria[i].minScore; else ev.criteria[i].minScore = Number(t.value); break;
      case 'req-name': ev.requirements[i].name = t.value; break;
      case 'vendor-name': ev.vendors[i].name = t.value; refreshNames = true; break;
      case 'evaluator-name': ev.evaluators[i].name = t.value; refreshNames = true; break;
      case 'score': {
        var x = num(t.value);
        ev.scores[state.activeEvaluator][Number(t.getAttribute('data-v'))][Number(t.getAttribute('data-c'))] = x;
        t.classList.toggle('invalid', x !== null && (!isFinite(x) || x < ev.scale.min || x > ev.scale.max));
        break;
      }
      default: return;
    }
    if (refreshNames) {
      // keep labels elsewhere in sync without re-rendering the input being typed in
      if (k === 'evaluator-name') { var tab = document.querySelector('#evalTabs [data-i="' + i + '"]'); if (tab) tab.textContent = t.value; }
      if (k === 'vendor-name' || k === 'crit-name') { renderRequirements(); renderScores(); }
    }
    renderResults();
    save();
  });

  document.addEventListener('change', function (e) {
    var t = e.target;
    if (t.getAttribute('data-k') === 'comp') {
      var v = Number(t.getAttribute('data-v')), i = Number(t.getAttribute('data-i'));
      state.ev.compliance[v][i] = t.value === 'pass' ? true : t.value === 'fail' ? false : null;
      t.className = 'comp ' + t.value;
      renderResults(); save();
    }
  });

  $('evTitle').addEventListener('input', function () { state.ev.title = this.value; save(); renderPrintMeta(); });
  $('evScale').addEventListener('change', function () {
    var p = this.value.split('-').map(Number);
    rescale(p[0], p[1]);
    renderEditors(); renderResults(); save();
    message('ok', 'Scale changed to ' + p[0] + '-' + p[1] + '; existing scores and minimums were rescaled proportionally.');
  });
  $('disMethod').addEventListener('change', function () { state.disMethod = this.value; renderResults(); });
  $('disThreshold').addEventListener('input', function () { state.disThreshold = Number(this.value); renderResults(); });
  $('wiCriterion').addEventListener('change', function () { state.wiCriterion = Number(this.value); state.wiWeight = null; renderWhatIf(); });
  $('wiWeight').addEventListener('input', function () { state.wiWeight = Number(this.value); renderWhatIf(); });

  $('importFile').addEventListener('change', function () {
    var f = this.files && this.files[0];
    if (!f) return;
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var ev = JSON.parse(String(reader.result));
        if (ev && ev.evaluation && !ev.scores) ev = ev.evaluation;   // accept a scenario from data/dev.json too
        var v = B.validate(ev);
        if (!v.ok) { message('error', '<strong>That file is not a valid BidScore evaluation:</strong><ul>' + v.errors.slice(0, 6).map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>'); return; }
        setEvaluation(ev);
        message('ok', 'Imported ' + esc(f.name) + '.');
      } catch (err) { message('error', 'Could not read that file as JSON.'); }
    };
    reader.readAsText(f);
    this.value = '';
  });

  // ------------------------------------------------------------ start
  setEvaluation(loadStored() || clone(window.BIDSCORE_SAMPLE));
  window.__bidscore = { state: state, analysis: function () { return lastAnalysis; } };
})();
