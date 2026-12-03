// Accuracy test for AI inquiry triage (brief: test on at least 30 realistic inquiries, report results).
//   OPENAI_API_KEY=sk-... node scripts/triage-eval.js            run all samples, write docs/ai-triage-eval.md
//   node scripts/triage-eval.js --limit=5 --no-write              quick check, print only
// Without OPENAI_API_KEY it only checks the sample set and exits. Each sample is one Responses API
// call with the same prompt and validation the app uses (createInquiryTriager in lib/adminAi.js).
const fs = require('node:fs');
const path = require('node:path');
const { createInquiryTriager, TRIAGE_PILLARS, TRIAGE_VALUES } = require('../lib/adminAi');
const { inquiryTypes } = require('../site-content');
const { staff, samples } = require('./triage-eval-samples');

const FIELDS = ['type', 'pillars', 'value', 'spam', 'owner'];
// True when two pillar lists hold the same pillars, in any order.
const samePillars = (a = [], b = []) => [...a].sort().join(',') === [...b].sort().join(',');

// Checks the sample set itself before spending any AI calls: at least 30 samples, and every
// expected value is one the app allows. Throws with the first problem found.
function validateSamples(list = samples, people = staff) {
  const ids = new Set(people.map((person) => person.user_id));
  if (list.length < 30) throw new Error(`Need at least 30 samples, found ${list.length}.`);
  for (const { id, inquiry, expected } of list) {
    const bad = (why) => new Error(`Sample ${id}: ${why}`);
    if (!inquiry || typeof inquiry.message !== 'string' || !inquiry.message.trim()) throw bad('missing message');
    if (!Object.hasOwn(inquiryTypes, inquiry.inquiry_type) || !Object.hasOwn(inquiryTypes, expected.type)) throw bad('unknown type');
    if (!Array.isArray(expected.pillars) || expected.pillars.some((p) => !TRIAGE_PILLARS.includes(p))) throw bad('unknown pillar');
    if (!TRIAGE_VALUES.includes(expected.value) || typeof expected.spam !== 'boolean') throw bad('bad value or spam');
    if (expected.owner !== undefined && expected.owner !== null && !ids.has(expected.owner)) throw bad('unknown owner');
  }
  return true;
}

// true / false per field; null when that field isn't scored for this sample.
function scoreSample(expected, actual) {
  return {
    type: actual.type === expected.type,
    pillars: samePillars(actual.pillars, expected.pillars),
    value: actual.value === expected.value,
    spam: actual.spam === expected.spam,
    owner: expected.owner === undefined ? null : (actual.owner_id || null) === expected.owner,
  };
}

// Accuracy per field (correct / scored) and overall, from every sample's score.
function summarize(results) {
  const fields = Object.fromEntries(FIELDS.map((field) => {
    const scored = results.filter((r) => r.score && r.score[field] !== null);
    const failed = results.filter((r) => !r.score).length; // an AI error counts as wrong
    return [field, { correct: scored.filter((r) => r.score[field]).length, total: scored.length + failed }];
  }));
  const spam = { tp: 0, fp: 0, fn: 0, tn: 0 };
  for (const r of results.filter((x) => x.actual)) {
    const key = r.expected.spam ? (r.actual.spam ? 'tp' : 'fn') : (r.actual.spam ? 'fp' : 'tn');
    spam[key] += 1;
  }
  return { fields, spam, errors: results.filter((r) => r.error).length, total: results.length };
}

// Formatting for the report: a percentage, and any value as readable text.
const pct = ({ correct, total }) => (total ? `${Math.round((100 * correct) / total)}%` : 'n/a');
const show = (v) => (Array.isArray(v) ? (v.join(', ') || 'none') : v === null || v === undefined ? 'none' : String(v));

// The results as a Markdown report (docs/ai-triage-eval.md): the summary table, then every sample.
function report(results, summary, model) {
  const lines = [
    '# AI inquiry triage: accuracy test', '',
    `Run ${new Date().toISOString().slice(0, 10)} with \`${model}\` on ${summary.total} realistic, made-up inquiries (\`scripts/triage-eval-samples.js\`), using the same prompt and validation as the app. Re-run with \`npm run eval:triage\`.`, '',
    '| Field | Correct | Accuracy |', '| --- | --- | --- |',
    ...FIELDS.map((f) => `| ${f} | ${summary.fields[f].correct} of ${summary.fields[f].total} | ${pct(summary.fields[f])} |`), '',
    `Spam: ${summary.spam.tp} caught, ${summary.spam.fn} missed, ${summary.spam.fp} false alarms, ${summary.spam.tn} correctly passed. AI errors: ${summary.errors}.`, '',
    'Pillars count as correct only when the set matches exactly. Owner is scored against the staff member who usually handles that inquiry type (none for spam); samples without a clear owner are not scored for owner. Likely value is a judgement call, so expect the most disagreement there.', '',
    '## Disagreements', '', '| # | Field | Expected | AI |', '| --- | --- | --- | --- |',
  ];
  for (const r of results) {
    if (r.error) { lines.push(`| ${r.id} | (error) | | ${r.error.replace(/\|/g, '/')} |`); continue; }
    for (const f of FIELDS) {
      if (r.score[f] === false) {
        const key = f === 'owner' ? 'owner_id' : f;
        lines.push(`| ${r.id} | ${f} | ${show(r.expected[f])} | ${show(r.actual[key])} |`);
      }
    }
  }
  return lines.join('\n') + '\n';
}

// Reads the command-line options, runs each sample through the AI, scores it, and prints or
// writes the report.
async function main() {
  validateSamples();
  const args = process.argv.slice(2);
  const limit = Number((args.find((a) => a.startsWith('--limit=')) || '').split('=')[1]) || samples.length;
  if (!process.env.OPENAI_API_KEY?.trim()) {
    console.log(`Sample set OK: ${samples.length} inquiries. Set OPENAI_API_KEY to run the accuracy test against the OpenAI API.`);
    return;
  }
  const model = process.env.OPENAI_MODEL?.trim() || 'gpt-4.1-mini';
  const triage = createInquiryTriager();
  const results = [];
  for (const sample of samples.slice(0, limit)) {
    try {
      const actual = await triage(sample.inquiry, staff);
      results.push({ ...sample, actual, score: scoreSample(sample.expected, actual) });
      process.stdout.write('.');
    } catch (error) {
      results.push({ ...sample, error: error.message || String(error) });
      process.stdout.write('x');
    }
  }
  const summary = summarize(results);
  console.log(`\n\nAI triage accuracy (${model}, ${results.length} inquiries)`);
  for (const f of FIELDS) console.log(`  ${f.padEnd(8)} ${summary.fields[f].correct}/${summary.fields[f].total}  ${pct(summary.fields[f])}`);
  console.log(`  spam: ${summary.spam.tp} caught, ${summary.spam.fn} missed, ${summary.spam.fp} false alarms; errors: ${summary.errors}`);
  if (!args.includes('--no-write')) {
    const file = path.join(__dirname, '../docs/ai-triage-eval.md');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, report(results, summary, model));
    console.log(`\nWrote ${path.relative(process.cwd(), file)}`);
  }
}

if (require.main === module) {
  main().catch((error) => { console.error(error.message || error); process.exitCode = 1; });
}

module.exports = { validateSamples, scoreSample, summarize, report };
