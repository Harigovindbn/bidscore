# BidScore

BidScore scores vendors in an RFP in your browser. It weights the criteria, removes vendors that fail a mandatory requirement, shows where evaluators disagree, and checks whether a small change to the weights would change the winner.

Live demo: https://harigovindbn.github.io/bidscore/

![BidScore showing the sample CRM RFP: Falcon CRM Cloud recommended but fragile, two vendors excluded, one evaluator disagreement](docs/screenshot.png)

## The problem

Business analysts and procurement teams often run vendor evaluations in a spreadsheet. Each evaluator scores each vendor, someone adds the weights, and the vendor with the highest total wins. That setup has three weak points:

1. **Spreadsheets contain errors.** In Raymond Panko's review of field audits of real spreadsheets, the more recent audits, which used better methods, "found errors in at least 86% of the spreadsheets audited" [1]. Computerworld summarised the same research as 49 of 54 audited spreadsheets (91%) containing errors [2].
2. **Averages hide disagreement.** UK government bid-evaluation guidance tells moderators to "agree a single justifiable consensus score", and says that score "should not simply be an average" [3]. A plain spreadsheet averages the scores anyway and never shows which scores need that discussion.
3. **Weights are judgement calls, but nobody tests them.** The same guidance says to "scenario test the model before finalising to check it works as expected" [3]. In practice, few evaluation sheets show whether the winner would change if price mattered a little more.

BidScore does the arithmetic in one tested engine and puts the consensus and sensitivity checks beside the ranking.

## What it does

- **Weighted totals.** You can enter weights as any numbers. They are normalised to 100%. Each vendor's total runs from 0 to 100: the mean score per criterion across evaluators, normalised to the scale, multiplied by the weight. Tied vendors share a rank (1, 1, 3).
- **Mandatory requirements.** There are two kinds:
  - *Pass/fail gates*, such as "customer data hosted in the UAE". A vendor marked Fail or Unconfirmed is excluded.
  - *Minimum scores* on a criterion, such as security of at least 3 out of 5. A vendor whose mean score is below the minimum is excluded.

  Excluded vendors stay visible, with the reason, but cannot win.
- **Evaluator disagreement.** For every vendor and criterion, BidScore measures how far the most extreme evaluator sits from the average of the others, as a share of the scale. Cells at or above the threshold are flagged, and the evaluator responsible is named.
- **Weight sensitivity.** For each criterion, BidScore finds the smallest increase and the smallest decrease in its weight, in percentage points, at which another eligible vendor ties the leader. The other weights are rescaled proportionally. It also shows who leads at -10 and +10 points, and has a "what if?" slider. The winner is called **fragile** if any single weight change of 10 points or less flips it.
- **Recommendation pack.**
  - A CSV export that opens in Excel. It is UTF-8 with a BOM, protected against formula injection, and holds a summary table plus every raw score.
  - A print view (Print / PDF) that hides the editors and adds the criteria, requirements and all score sheets.
- **Editing and import/export.** You can edit criteria, weights, minimums, requirements, vendors, evaluators and scores on the page. You can import and export the whole evaluation as JSON. Everything runs in the browser. `localStorage` remembers your last evaluation only if it is available.
- **Sample RFP**, loaded by default: "CRM platform for a Dubai retail group". It has 5 vendors, 7 criteria, 4 evaluators and 2 mandatory requirements. In the sample:
  - The vendor with the highest raw score (Meridian Engage) fails the UAE data-residency requirement.
  - A second vendor falls below the security minimum.
  - The IT architect's score of 1 for Sandline's integration, against 4, 4 and 4 from the others, is flagged.
  - The winner, Falcon CRM Cloud, leads by only 0.63 points and is fragile. Cutting "Local support & SLA" by 1.8 points or raising "5-year total cost" by 2.0 points hands the lead to Oasis Customer Suite.

## How to use it

1. Open the [live demo](https://harigovindbn.github.io/bidscore/), or open `index.html` directly from a clone. It needs no build step and no server.
2. Edit **Criteria & weights**. Add a minimum score where a criterion is a knockout.
3. Add **Mandatory requirements** and mark each vendor Pass, Fail or Unconfirmed.
4. Enter each evaluator's **Scores**. Pick the evaluator with the tabs.
5. Read the summary tiles, the **Ranking**, the **Weight sensitivity** table and the **Evaluator disagreement** heat map. Discuss flagged cells before you decide.
6. Click **Export CSV** for Excel, **Print / PDF** for the recommendation pack, and **Export JSON** to save the evaluation.

The engine also works in Node:

```js
const B = require('./src/engine.js');
const a = B.analyse(require('./data/sample-rfp.json'));
console.log(a.ranking.winner, a.sensitivity.minFlip, a.disagreement.flagged.length);
```

Run the tests (Node 22, no dependencies):

```
npm test                 # node --test
npm run eval:check       # regenerate data and reproduce every stored evaluation number
```

## How accurate is it?

The arithmetic has no "accuracy" to measure. It is checked by unit tests:

- hand-computed totals;
- renormalisation, ties, exclusion, validation and CSV escaping;
- the analytic flip points, checked against a brute-force grid search over 300 random evaluations.

The three **analytical flags** are a different matter, because they are judgements made from noisy scores. I measured them on labelled synthetic RFP evaluations with planted issues:

- **Disagreement.** In some vendor x criterion cells, one evaluator's score is pushed 35-60% of the scale (dev) or 30-65% (held-out) away from their honest score. Those cells are the positives. Every other cell has only ordinary scoring noise and evaluator bias.
- **Fragile winner.** The label comes from the *true*, noise-free vendor quality that the generator knows and the tool never sees. A scenario is fragile if, on the true quality and the true eligible set, moving any one criterion's weight by 10 points or less changes the winner. The tool sees only rounded, noisy evaluator scores and has to predict this. The truth labels are computed by separate brute-force code (`scripts/lib/truth.js`), not by the engine.
- **Mandatory failures.**
  - Pass/fail gates are facts entered by the user. The tool reads them exactly, so a score of 1.0 is expected, not impressive.
  - Minimum-score knockouts are labelled from the true quality, while the tool sees only the mean of the rounded scores.

**Protocol:**

1. Tune thresholds on the dev set only (`eval/tuning.json`).
2. Freeze. `eval/FROZEN.json` records sha256 hashes of the engine, the evaluation code, the dev data and the thresholds.
3. Only then write a separate held-out generator with different settings: a 0-10 scale instead of 1-5, 4-6 evaluators instead of 3-4, 3-7 vendors, 4-10 criteria, more skewed weights, wider noise, a different minimum level, and 0-3 requirements.
4. Run the held-out set once (`eval/holdout_first_run.json`).

The git history shows this order. A test checks that the frozen files are unchanged and that every number below reproduces exactly.

Frozen thresholds: disagreement method `loo` (leave-one-out), threshold **0.45** of the scale span; fragility flag at **10** points.

**Dev set:** 200 scenarios, 6,526 cells, 295 planted disagreements, 62 fragile winners, 1,011 vendors.

| Flag | Unit | Precision | Recall | F1 | TP / FP / FN |
|---|---|---|---|---|---|
| Evaluator disagreement | cell | 0.7143 | 0.6102 | 0.6581 | 180 / 72 / 115 |
| Fragile winner | scenario | 0.5556 | 0.6452 | 0.5970 | 40 / 32 / 22 |
| Mandatory: pass/fail gates | vendor | 1.0000 | 1.0000 | 1.0000 | 126 / 0 / 0 |
| Mandatory: minimum-score knockouts | vendor | 0.8385 | 0.6089 | 0.7055 | 109 / 21 / 70 |
| Mandatory: any exclusion | vendor | 0.9399 | 0.7739 | 0.8488 | 219 / 14 / 64 |

**Held-out set (first and only run):** 150 scenarios, 5,158 cells, 296 planted disagreements, 37 fragile winners, 757 vendors.

| Flag | Unit | Precision | Recall | F1 | TP / FP / FN |
|---|---|---|---|---|---|
| Evaluator disagreement | cell | 0.4743 | 0.5608 | 0.5139 | 166 / 184 / 130 |
| Fragile winner | scenario | 0.7647 | 0.7027 | 0.7324 | 26 / 8 / 11 |
| Mandatory: pass/fail gates | vendor | 1.0000 | 1.0000 | 1.0000 | 112 / 0 / 0 |
| Mandatory: minimum-score knockouts | vendor | 0.8627 | 0.8408 | 0.8516 | 132 / 21 / 25 |
| Mandatory: any exclusion | vendor | 0.9212 | 0.9289 | 0.9250 | 222 / 19 / 17 |

Other measurements, from the same files:

| | Dev | Held-out |
|---|---|---|
| Flagged and planted cells where the named outlier evaluator is the planted one | 0.9611 | 0.9337 |
| Fragile-winner accuracy | 0.73 | 0.8733 |
| Tool's winner = true best vendor (on true quality) | 154 / 198 (0.7778) | 124 / 149 (0.8322) |

Disagreement detection got **worse** on the held-out set (F1 0.66 to 0.51). Fragility and knockouts got better, probably because 4-6 evaluators average away more noise than 3-4 do. I report the held-out numbers as they came out. Nothing was re-tuned after seeing them.

### Known misses

These are taken from the actual errors in `eval/error_analysis.json` (produced by `scripts/error-analysis.js`).

- **A fixed disagreement threshold does not adapt to noisy panels.** On held-out scenarios with high scoring noise (noise SD of 0.14 of the scale or more), disagreement precision falls to 0.287: 154 false alarms against 62 true flags. On low-noise held-out scenarios it is 0.9508. Honest but inconsistent panels look like planted disagreements.
- **Planted disagreements hidden by rounding and noise.** On the 1-5 scale, a planted shift of about 1.4-2.4 points often rounds to a one-point gap, or is partly cancelled by that evaluator's own noise. Of the 115 missed dev cells, 65 had an observed spread of only 0.25-0.35. That is indistinguishable from normal disagreement.
- **Fragility near the 10-point line.** Noise moves the observed flip point. 8 of the 22 missed dev fragile winners had an observed smallest flip of 10-15 points. 15 of the 32 dev false alarms had an observed flip under 5 points, even though the true winner was robust. A reported flip point is an estimate, not a fact about the vendors.
- **Borderline knockouts.** 67 of the 70 missed dev knockouts were vendors whose true score was within 10% of the scale below the minimum. Typically the true score was around 2.7-2.9 and the evaluators' rounded scores averaged 3.0 or more. All 21 held-out knockout false alarms were vendors within 10% above the minimum.

## Limitations

- The accuracy figures come from **synthetic** scenarios with an assumed noise model: normal-like scoring noise, evaluator bias, and one outlier per disagreement. Real evaluation panels may behave differently. No real RFP data was used.
- Totals use the **mean** score across evaluators. The UK guidance in [3] recommends a moderated consensus score instead. BidScore shows where moderation is needed. To score on agreed values, keep a copy of the evaluation with a single "Consensus" evaluator holding the moderated scores.
- Sensitivity analysis changes **one criterion at a time** with proportional renormalisation. It does not search combinations of weight changes, and it does not model score uncertainty.
- The weighted-sum model is linear and compensatory: a strong score on one criterion can offset a weak one. Use minimum scores where that is not acceptable. A score of 5 on price only makes sense if the evaluators agree what a 5 means. The sample uses "higher = cheaper".
- A cell nobody scored counts as the scale minimum in totals. BidScore warns you when cells are blank.
- This is a decision-support tool, not a procurement system. It has no audit trail, user accounts or document storage.

## Project layout

```
index.html                  the app (open directly or via GitHub Pages)
assets/app.js               UI (vanilla JS, no dependencies)
assets/styles.css           styles, including @media print for the recommendation pack
assets/sample.js            the sample RFP for the browser (kept identical to data/sample-rfp.json by a test)
src/engine.js               pure engine: validate, computeTotals, rankVendors, mandatoryFailures,
                            disagreements, sensitivity, toCSV (browser + Node)
tests/                      node --test suites: engine, sensitivity (vs brute force), CSV, sample, frozen evaluation
scripts/generate-dev.js     seeded dev-set generator (1-5 scale)
scripts/generate-holdout.js seeded held-out generator (0-10 scale), written after the freeze
scripts/lib/                RNG, independent truth labelling, evaluation metrics, hashing
scripts/eval.js             tune | dev | holdout (one-time) | check
scripts/freeze.js           writes eval/FROZEN.json (once)
scripts/error-analysis.js   breakdown of misses -> eval/error_analysis.json
scripts/screenshot.js       Playwright UI check (desktop/mobile screenshots, print PDF, CSV download)
data/                       sample-rfp.json, dev.json (200 scenarios), holdout.json (150 scenarios)
eval/                       tuning.json, dev_results.json, FROZEN.json, holdout_first_run.json, error_analysis.json
docs/screenshot.png         desktop screenshot (1280x900 @2x)
.github/workflows/ci.yml    node --test + evaluation reproduction on Node 22
```

## How this was built

I designed and directed this project and built it with Claude (Anthropic's AI assistant) as a coding partner. Every number above comes from the code and data in this repository and can be reproduced with the tests.

Harigovind B Nair · [LinkedIn](https://www.linkedin.com/in/harigovind-balan-nair-7b99b0373)

## Sources

1. Raymond R. Panko, "Spreadsheet Errors: What We Know. What We Think We Can Do.", Proceedings of the EuSpRIG Spreadsheet Risk Symposium, 2000. https://arxiv.org/pdf/0802.3457.pdf
2. Computerworld, "Audits find errors in 49 out of 54 spreadsheets" (sidebar, 24 May 2004). https://www.computerworld.com/article/1704893/sidebar-oops.html
3. UK Government (Crown copyright), "Bid evaluation guidance note", May 2021, sections 4.1.3 and 9.3.2. https://assets.publishing.service.gov.uk/media/60a387e48fa8f56a3e32fa9a/Bid_evaluation_guidance_note_May_2021.pdf
