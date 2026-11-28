import { createHash } from 'node:crypto';

export const labels = {
  regression: 'New failure',
  introduced: 'New test failing',
  uncertain: 'Failure needs context',
  mixed: 'Mixed baseline',
  recurring: 'Previously failed',
  missing: 'Case absent',
  skipped: 'Newly skipped',
  slower: 'Slower',
  recovered: 'Now passing',
};

const gateKinds = new Set(['regression', 'introduced', 'uncertain', 'missing', 'skipped']);
const ordering = Object.keys(labels);

function median(values) {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function classify(current, counts, complete) {
  if (!current) return 'missing';
  if (current.outcome === 'fail') {
    if (counts.fail) return counts.pass ? 'mixed' : 'recurring';
    if (complete && counts.pass >= 2) return 'regression';
    if (complete && counts.absent >= 2 && counts.skip === 0 && counts.pass === 0) return 'introduced';
    return 'uncertain';
  }
  if (current.outcome === 'skip' && counts.pass + counts.fail > 0 && counts.skip === 0) return 'skipped';
  if (current.outcome === 'pass' && counts.fail > 0) return 'recovered';
  return null;
}

function state(report) {
  if (report === null) return 'unavailable';
  return report.size === 0 ? 'empty' : 'present';
}

export function compareRuns({ lanes, baseline, candidate }, { hideNames = false } = {}) {
  const coverage = [];
  const findings = [];
  const totals = { observed: 0, pass: 0, fail: 0, skip: 0 };
  const timingRule = { minimumSamples: 2, minimumSeconds: 0.1, minimumRatio: 0.25 };

  for (const lane of lanes) {
    const reports = baseline.map((run) => run.reports.get(lane));
    const current = candidate.reports.get(lane);
    const prior = new Map();
    for (const report of reports) {
      for (const [key, entry] of report ?? []) prior.set(key, entry);
    }
    const baselineCoverage = reports.map((report) => ({ state: state(report), count: report?.size ?? null }));
    const currentState = state(current);
    coverage.push({
      lane,
      baseline: baselineCoverage,
      candidate: { state: currentState, count: current?.size ?? null },
      historicalCases: prior.size,
    });
    if (currentState !== 'present') continue;

    const complete = baselineCoverage.every((report) => report.state === 'present');
    const allCases = new Map([...prior, ...current]);
    for (const [key, { identity }] of allCases) {
      const entry = current.get(key);
      if (entry) {
        totals.observed += 1;
        totals[entry.outcome] += 1;
      }
      const counts = { pass: 0, fail: 0, skip: 0, absent: 0, unknown: 0 };
      const samples = [];
      for (const report of reports) {
        const observation = report?.get(key);
        if (!observation) {
          counts[report?.size ? 'absent' : 'unknown'] += 1;
          continue;
        }
        counts[observation.outcome] += 1;
        if (observation.outcome === 'pass' && observation.time !== null) samples.push(observation.time);
      }
      let kind = classify(entry, counts, complete);
      let timing = null;
      if (!kind && entry?.outcome === 'pass' && entry.time !== null &&
          samples.length >= timingRule.minimumSamples) {
        const baselineSeconds = median(samples);
        const increase = entry.time - baselineSeconds;
        if (increase + Number.EPSILON >= timingRule.minimumSeconds &&
            entry.time + Number.EPSILON >= baselineSeconds * (1 + timingRule.minimumRatio)) {
          kind = 'slower';
          timing = { baselineSeconds, candidateSeconds: entry.time, samples: samples.length };
        }
      }
      if (kind) {
        const visibleIdentity = identity.filter(Boolean).join(' › ');
        findings.push({
          kind,
          lane,
          test: hideNames ? 'Case ' + createHash('sha256').update(lane + '\u0000' + key).digest('hex').slice(0, 12) : visibleIdentity,
          baseline: counts,
          candidate: entry?.outcome ?? 'absent',
          timing,
        });
      }
    }
  }

  findings.sort((a, b) => ordering.indexOf(a.kind) - ordering.indexOf(b.kind) ||
    (a.lane > b.lane ? 1 : a.lane < b.lane ? -1 : 0) ||
    (a.test > b.test ? 1 : a.test < b.test ? -1 : 0));
  return {
    version: 1,
    candidate: candidate.id,
    baseline: baseline.map((run) => run.id),
    totals,
    timingRule,
    gate: {
      coverageGaps: coverage.filter((lane) => lane.candidate.state !== 'present').length,
      findings: findings.filter((finding) => gateKinds.has(finding.kind)).length,
    },
    coverage,
    findings,
  };
}
