import { labels } from './compare.js';

const ansiCodes = { teal: 36, white: 97, muted: 90, red: 91, yellow: 93, green: 92, bold: 1 };
const colorByKind = {
  regression: 'red', introduced: 'red', uncertain: 'yellow', mixed: 'yellow',
  recurring: 'yellow', missing: 'yellow', skipped: 'yellow', slower: 'teal', recovered: 'green',
};
const controls = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

function visible(value) {
  return value.replace(controls, ' ');
}

function markdown(value) {
  return visible(value).replace(/[!"#$%&'()*+,./:;<=>?@[\\\]^_\x60{|}~-]/g, '\\$&');
}

function coverageCell(report) {
  return report.state === 'present' ? String(report.count) : report.state;
}

function countText(count, singular, plural = singular + 's') {
  return count + ' ' + (count === 1 ? singular : plural);
}

function historyText(counts) {
  return [
    [counts.pass, 'pass'], [counts.fail, 'fail'], [counts.skip, 'skip'],
    [counts.absent, 'absent'], [counts.unknown, 'unknown'],
  ].filter(([count]) => count).map(([count, label]) => count + ' ' + label).join(' · ');
}

function timingText(timing) {
  const time = (seconds) => (seconds * 1000).toLocaleString('en-US', { maximumFractionDigits: 1 }) + ' ms';
  return time(timing.baselineSeconds) + ' → ' + time(timing.candidateSeconds) +
    ' (' + timing.samples + ' baseline timings)';
}

export function renderMarkdown(report) {
  const ids = report.baseline.map(markdown).join(', ');
  const lines = [
    '# Runweft handoff',
    '',
    'Candidate **' + markdown(report.candidate) + '** compared with ' + ids + '.',
    '',
    '**' + report.totals.observed + ' observed** · ' + report.totals.pass + ' passed · ' +
      report.totals.fail + ' failed · ' + report.totals.skip + ' skipped',
    '',
    '**Review gate** · ' + countText(report.gate.findings, 'finding') + ' · ' + countText(report.gate.coverageGaps, 'candidate coverage gap'),
    '',
    '## Report coverage',
    '',
    '| Lane | ' + report.baseline.map(markdown).join(' | ') + ' | Candidate | Historical cases |',
    '| --- | ' + report.baseline.map(() => '---:').join(' | ') + ' | ---: | ---: |',
    ...report.coverage.map((lane) =>
      '| ' + markdown(lane.lane) + ' | ' + lane.baseline.map(coverageCell).join(' | ') + ' | ' +
      coverageCell(lane.candidate) + ' | ' + lane.historicalCases + ' |'),
    '',
    'Cases from empty or unavailable candidate reports are excluded from per-case findings.',
    '',
    '## Findings',
    '',
  ];
  if (!report.findings.length) lines.push('No findings in the supplied candidate reports.', '');
  for (const finding of report.findings) {
    lines.push('- **' + labels[finding.kind] + '** · ' + markdown(finding.lane) + ' · ' + markdown(finding.test));
    const evidence = 'Candidate ' + finding.candidate + ' · baseline ' + historyText(finding.baseline);
    lines.push('  ' + evidence + (finding.timing ? ' · ' + timingText(finding.timing) : '') + '.');
  }
  return lines.join('\n') + '\n';
}

function wrapWords(text, width) {
  const lines = [];
  let current = '';
  for (const word of text.split(/ +/)) {
    if (current && current.length + word.length + 1 > width) {
      lines.push(current);
      current = '';
    }
    current += (current ? ' ' : '') + word;
  }
  lines.push(current);
  return lines;
}

export function renderTerminal(report, { color = false, columns = 100 } = {}) {
  function paint(style, phrase) {
    return color ? '\x1b[' + ansiCodes[style] + 'm' + phrase + '\x1b[0m' : phrase;
  }
  const wide = columns >= 88;
  const rule = paint('muted', '  ' + '─'.repeat(Math.min(94, Math.max(20, columns - 4))));
  const lines = [
    '',
    '  ' + paint('teal', '◆ RUNWEFT') + paint('muted', '  /  JUnit run comparison'),
    '',
    '  ' + paint('bold', report.candidate) + paint('muted', '  vs  ') + report.baseline.join(', '),
    '  ' + report.totals.observed + ' observed   ' + paint('green', report.totals.pass + ' passed') +
      '   ' + paint(report.totals.fail ? 'red' : 'muted', report.totals.fail + ' failed') +
      '   ' + paint('muted', report.totals.skip + ' skipped'),
    rule,
    '  ' + paint('white', 'REPORT COVERAGE'),
    '',
  ];

  for (const lane of report.coverage) {
    const current = lane.candidate.state;
    const currentText = current === 'present' ? countText(lane.candidate.count, 'case') : current.toUpperCase();
    const prefix = '  ' + paint('bold', wide ? lane.lane.padEnd(17) : lane.lane) + '  ' +
      paint(current === 'present' ? 'teal' : 'yellow', wide ? currentText.padEnd(13) : currentText);
    const baseline = paint('muted', 'baseline  ' + lane.baseline.map(coverageCell).join(' / '));
    lines.push(wide ? prefix + '  ' + baseline : prefix + '\n    ' + baseline);
    if (current !== 'present') {
      lines.push(paint('muted', '    ' + lane.historicalCases + ' historical cases have no candidate lane evidence'));
    }
  }
  const check = report.gate.findings + report.gate.coverageGaps;
  lines.push(rule, '  ' + paint('white', 'FINDINGS') + '  ' + paint(check ? 'yellow' : 'green',
    check ? countText(report.gate.findings, 'gate finding') + ' · ' + countText(report.gate.coverageGaps, 'coverage gap') : 'Review gate clear'), '');
  if (!report.findings.length) lines.push('  No case findings in the supplied candidate reports.');
  for (const finding of report.findings) {
    const label = labels[finding.kind];
    const location = finding.lane + ' / ' + visible(finding.test);
    const detail = 'baseline  ' + historyText(finding.baseline) +
      (finding.timing ? '   |   ' + timingText(finding.timing) : '   |   candidate  ' + finding.candidate);
    if (wide) {
      lines.push('  ' + paint(colorByKind[finding.kind], label.padEnd(21)) + '  ' + location);
      lines.push(' '.repeat(25) + paint('muted', detail));
    } else {
      lines.push('  ' + paint(colorByKind[finding.kind], label));
      lines.push(...wrapWords(location, columns - 4).map((line) => '    ' + line));
      lines.push(...wrapWords(detail, columns - 4).map((line) => '    ' + paint('muted', line)), '');
    }
  }
  lines.push('', rule, '');
  return lines.join('\n');
}
