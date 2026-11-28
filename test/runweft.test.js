import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { compareRuns } from '../src/compare.js';
import { parseJUnit } from '../src/input.js';

const cli = fileURLToPath(new URL('../bin/runweft.js', import.meta.url));
const demoManifest = fileURLToPath(new URL('../examples/manifest.json', import.meta.url));
const xml = (cases) => '<testsuite name="slot">' + cases + '</testsuite>';
const caseXml = (name, outcome = '', time = '') =>
  '<testcase name="' + name + '" time="' + time + '">' + outcome + '</testcase>';

function run(...args) {
  return spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });
}

test('compares all demo categories through the installed-command entry point', () => {
  const output = run('demo', '--format', 'json');
  assert.equal(output.status, 0, output.stderr);
  const report = JSON.parse(output.stdout);
  assert.deepEqual(report.totals, { observed: 7, pass: 3, fail: 3, skip: 1 });
  assert.deepEqual(report.findings.map((finding) => finding.kind),
    ['regression', 'introduced', 'mixed', 'missing', 'skipped', 'slower', 'recovered']);
  assert.deepEqual(report.findings.find((finding) => finding.kind === 'slower').timing,
    { baselineSeconds: 0.32, candidateSeconds: 0.59, samples: 3 });
  assert.deepEqual(report.gate, { coverageGaps: 1, findings: 4 });
  assert.deepEqual(report.coverage.at(-1).candidate, { state: 'unavailable', count: null });
  assert.equal(report.coverage.at(-1).historicalCases, 3);
  assert.ok(report.findings.every((finding) => finding.lane !== 'browser'));
});

test('exports the same result through a path and uses documented exit statuses', () => {
  const markdown = run('compare', demoManifest, '--format', 'markdown', '--gate');
  assert.equal(markdown.status, 1);
  assert.match(markdown.stdout, /^\s*# Runweft handoff/);
  assert.match(markdown.stdout, /\| browser \| 3 \| 3 \| 3 \| unavailable \| 3 \|/);
  const invalid = run('compare', demoManifest, '--format', 'html');
  assert.equal(invalid.status, 2);
  assert.equal(invalid.stdout, '');
  assert.match(invalid.stderr, /Expected --format/);
  assert.equal(run('--help').status, 0);
});

test('hides raw suite, class and case names in every output format', () => {
  for (const format of ['json', 'terminal', 'markdown']) {
    const output = run('demo', '--format', format, '--hide-names');
    assert.equal(output.status, 0);
    assert.doesNotMatch(output.stdout, /tax band|checkout|basket/);
    assert.match(output.stdout, /Case [a-f0-9]{12}/);
  }
});

test('parses nested, namespaced JUnit and ignores captured output', () => {
  const report = parseJUnit('<j:testsuites xmlns:j="urn:junit"><j:testsuite name="overall">' +
    '<j:testsuite name="region"><j:testcase name="contains &amp; char" classname="a" time="1e-2">' +
    '<j:error message="private contents">private log</j:error><j:system-out>extra</j:system-out>' +
    '</j:testcase></j:testsuite></j:testsuite></j:testsuites>');
  assert.deepEqual([...report.values()], [{
    identity: ['overall', 'region', 'a', 'contains & char'], outcome: 'fail', time: 0.01,
  }]);
});

test('fails clearly on unsupported retry encodings and invalid input', () => {
  assert.throws(() => parseJUnit(xml(caseXml('A', '<flakyFailure/>'))), /Retry-specific/);
  assert.throws(() => parseJUnit(xml(caseXml('A').repeat(2))), /Duplicate testcase/);
  assert.throws(() => parseJUnit(xml(caseXml('A', '<failure/><skipped/>'))), /Multiple outcome/);
  assert.throws(() => parseJUnit(xml(caseXml('A', '', 'NaN'))), /Invalid testcase time/);
  assert.throws(() => parseJUnit('<!DOCTYPE testsuite><testsuite/>'), /Document types/);
  assert.throws(() => parseJUnit('<testsuite><testcase>'), /missing its name/);
});

test('marks failures with missing baseline evidence as uncertain and empty reports as unknown', () => {
  const passing = parseJUnit(xml(caseXml('A', '', '0.25')));
  const failing = parseJUnit(xml(caseXml('A', '<failure/>', '0.25')));
  const empty = parseJUnit(xml(''));
  const runWith = (id, data) => ({ id, reports: new Map([['api', data]]) });
  const baseline = [runWith('One', passing), runWith('Two', passing), runWith('Three', empty)];
  const data = compareRuns({ lanes: ['api'], baseline, candidate: runWith('Candidate', failing) });
  assert.equal(data.findings[0].kind, 'uncertain');
  assert.deepEqual(data.findings[0].baseline, { pass: 2, fail: 0, skip: 0, absent: 0, unknown: 1 });
  const gap = compareRuns({ lanes: ['api'], baseline, candidate: runWith('Candidate', empty) });
  assert.equal(gap.gate.coverageGaps, 1);
  assert.deepEqual(gap.findings, []);
});

test('uses only known passing times and both slowdown thresholds', () => {
  const results = (time) => parseJUnit(xml(caseXml('A', '', time) + caseXml('B', '', '1')));
  const runWith = (id, runTime) => ({ id, reports: new Map([['api', results(runTime)]]) });
  const baseline = [runWith('One', '0.09'), runWith('Two', '0.11'), runWith('Three', '')];
  const change = (time) => compareRuns({ lanes: ['api'], baseline, candidate: runWith('Candidate', time) });
  assert.deepEqual(change('0.16').findings, []);
  assert.deepEqual(change('0.20').findings[0].timing,
    { baselineSeconds: 0.1, candidateSeconds: 0.2, samples: 2 });
});

test('keeps slowdown evidence on a recovered case', () => {
  const runWith = (id, outcome, time) => ({
    id, reports: new Map([['api', parseJUnit(xml(caseXml('save', outcome, time)))]]),
  });
  const baseline = [
    runWith('First', '', '0.25'),
    runWith('Second', '', '0.25'),
    runWith('Third', '<failure/>', '0.01'),
  ];
  const report = compareRuns({ lanes: ['api'], baseline, candidate: runWith('Candidate', '', '1') });
  assert.equal(report.findings.length, 1);
  assert.equal(report.findings[0].kind, 'recovered');
  assert.deepEqual(report.findings[0].timing, { baselineSeconds: 0.25, candidateSeconds: 1, samples: 2 });
  assert.equal(report.gate.findings, 0);
});

test('compares three reports from Node’s JUnit reporter and gates a clean run', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'runweft-node-'));
  t.after(() => rm(dir, { recursive: true }));
  const spec = join(dir, 'calc.test.mjs');
  await writeFile(spec, "import { test } from 'node:test';\n" +
    "import { equal } from 'node:assert/strict';\n" +
    "test('rounds total', () => equal(Math.round(2.4), 2));\n");
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (key.startsWith('NODE_TEST_')) delete env[key];
  }
  for (const id of ['First', 'Second', 'Latest']) {
    const generated = spawnSync(process.execPath, ['--test', '--test-reporter=junit', '--test-reporter-destination=stdout', spec], { encoding: 'utf8', env });
    assert.equal(generated.status, 0, generated.stderr);
    assert.match(generated.stdout, /<testsuites>/, generated.stderr);
    await writeFile(join(dir, id + '.xml'), generated.stdout);
  }
  const row = (id) => ({ id, reports: { unit: id + '.xml' } });
  const manifest = join(dir, 'index.json');
  await writeFile(manifest, JSON.stringify({
    version: 1, lanes: ['unit'], baseline: [row('First'), row('Second')], candidate: row('Latest'),
  }));
  const output = run('compare', manifest, '--format', 'json', '--gate');
  assert.equal(output.status, 0, output.stderr);
  assert.equal(JSON.parse(output.stdout).totals.pass, 1);
});

test('rejects implicit coverage, malformed manifests, and missing report paths', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'runweft-index-'));
  t.after(() => rm(dir, { recursive: true }));
  const manifest = join(dir, 'index.json');
  const baseline = [{ id: 'One', reports: { api: null } }, { id: 'Two', reports: { api: null } }];
  const data = { version: 1, lanes: ['api'], baseline, candidate: { id: 'Now', reports: {} } };
  await writeFile(manifest, JSON.stringify(data));
  let output = run('compare', manifest);
  assert.equal(output.status, 2);
  assert.match(output.stderr, /Now \/ api: expected a relative report path, or null/);
  data.candidate.reports.api = 'missing.xml';
  await writeFile(manifest, JSON.stringify(data));
  output = run('compare', manifest);
  assert.equal(output.status, 2);
  assert.match(output.stderr, /Now \/ api: Report file is missing or unreadable/);
  await writeFile(manifest, '{}');
  output = run('compare', manifest);
  assert.equal(output.status, 2);
  assert.match(output.stderr, /Manifest version must be 1/);
});
