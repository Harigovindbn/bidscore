'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const B = require('../src/engine.js');
const { hand } = require('./helpers');

// Minimal RFC 4180 parser used to check the output round-trips.
function parseCSV(text) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\r' && text[i + 1] === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; i++; }
    else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

test('csvCell escapes quotes, commas and newlines', () => {
  assert.equal(B.csvCell('plain'), 'plain');
  assert.equal(B.csvCell('a,b'), '"a,b"');
  assert.equal(B.csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(B.csvCell('line1\nline2'), '"line1\nline2"');
  assert.equal(B.csvCell(null), '');
  assert.equal(B.csvCell(undefined), '');
  assert.equal(B.csvCell(true), 'TRUE');
  assert.equal(B.csvCell(NaN), '');
});

test('csvCell neutralises spreadsheet formulas in text but not numbers', () => {
  assert.equal(B.csvCell('=HYPERLINK("x")'), '"\'=HYPERLINK(""x"")"');
  assert.equal(B.csvCell('+1'), "'+1");
  assert.equal(B.csvCell('@SUM(A1)'), "'@SUM(A1)");
  assert.equal(B.csvCell(-3.5), '-3.5');
});

test('toCSV round-trips awkward names and contains totals and raw scores', () => {
  const ev = hand();
  ev.title = 'RFP, "phase 2"';
  ev.vendors[0].name = 'Acme, Inc.';
  ev.vendors[1].name = '=cmd';
  ev.criteria[0].name = 'Fit\n(core)';
  const text = B.toCSV(ev);
  assert.ok(text.endsWith('\r\n'));
  const rows = parseCSV(text);
  assert.deepEqual(rows[0], ['BidScore recommendation', 'RFP, "phase 2"']);
  assert.deepEqual(rows[2], ['Recommended vendor', "'=cmd"]);
  const header = rows[4];
  assert.equal(header[2], 'Weighted total (0-100)');
  assert.equal(header[5], 'Fit\n(core) mean (weight 50%)');
  assert.deepEqual(rows[5].slice(0, 4), ['1', "'=cmd", '62.5', 'TRUE']);
  assert.deepEqual(rows[6].slice(0, 4), ['2', 'Acme, Inc.', '57.5', 'TRUE']);
  const start = rows.findIndex((r) => r[0] === 'Evaluator');
  assert.equal(rows.length - start - 1, 2 * 2 * 3, 'one long-format row per evaluator x vendor x criterion');
  assert.deepEqual(rows[start + 1], ['E1', 'Acme, Inc.', 'Fit\n(core)', '5']);
});

test('toCSV marks excluded vendors with reasons', () => {
  const ev = hand();
  ev.requirements = [{ name: 'UAE data residency' }];
  ev.compliance = [[true], [false]];
  const rows = parseCSV(B.toCSV(ev));
  const b = rows.find((r) => r[1] === 'B');
  assert.equal(b[0], 'Excluded');
  assert.equal(b[3], 'FALSE');
  assert.match(b[4], /UAE data residency: Fails mandatory requirement/);
});
