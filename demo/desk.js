'use strict';
const byId = id => document.getElementById(id);
const choose = byId('window');
const filter = byId('filter');
const { comparisons, labels } = fixtureDesk;

function element(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}
for (const [index, { report }] of comparisons.entries()) {
  choose.add(new Option(report.baseline.join(' / '), String(index)));
}
for (const { lane } of comparisons[0].report.coverage) filter.add(new Option(lane, lane));

function selected() { return comparisons[Number(choose.value)]; }

function renderFindings() {
  const findings = selected().report.findings.filter(f => !filter.value || f.lane === filter.value);
  byId('count').textContent = findings.length + ' findings' + (filter.value ? ' in ' + filter.value : ' across all lanes');
  const rows = findings.map(finding => {
    const details = document.createElement('details');
    const summary = document.createElement('summary');
    summary.append(element('b', labels[finding.kind]), element('span', finding.test), element('small', finding.lane));
    const counts = Object.entries(finding.baseline).filter(([, count]) => count)
      .map(([name, count]) => count + ' ' + name).join(' · ');
    details.append(summary, element('p', 'Candidate ' + finding.candidate + ' · Baseline ' + counts));
    if (finding.timing) {
      const t = finding.timing;
      details.append(element('p', 'Passing baseline median ' + t.baselineSeconds + ' s → candidate ' +
        t.candidateSeconds + ' s (' + t.samples + ' timings)'));
    }
    return details;
  });
  byId('rows').replaceChildren(...(rows.length ? rows : [element('p', 'No case findings in this lane. See coverage above for report availability.')]));
}
function render() {
  const { report } = selected();
  byId('candidate').textContent = report.candidate;
  byId('gate').textContent = report.gate.findings + ' flagged findings · ' + report.gate.coverageGaps + ' candidate coverage gap';
  byId('summary').replaceChildren(...[['Observed', 'observed'], ['Passed', 'pass'], ['Failed', 'fail'], ['Skipped', 'skip']].map(([label,key]) => {
    const tile = document.createElement('div');
    tile.append(element('span', label), element('strong', report.totals[key]));
    return tile;
  }));
  const headings = document.createElement('tr');
  for (const name of ['Lane', ...report.baseline, report.candidate]) {
    const th = element('th', name);
    th.scope = 'col';
    headings.append(th);
  }
  byId('columns').replaceChildren(headings);
  byId('lanes').replaceChildren(...report.coverage.map(({lane, baseline, candidate}) => {
    const tr = document.createElement('tr');
    const th = element('th', lane);
    th.scope = 'row';
    tr.append(th);
    for (const item of [...baseline, candidate]) {
      const cell = element('td', item.state === 'present' ? item.count : item.state);
      cell.className = item.state;
      tr.append(cell);
    }
    return tr;
  }));
  renderFindings();
}
function download(format) {
  const { report, markdown } = selected();
  const json = format === 'json';
  const url = URL.createObjectURL(new Blob([json ? JSON.stringify(report, null, 2) + '\n' : markdown],
    { type: json ? 'application/json' : 'text/markdown;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'runweft-' + report.candidate + '.' + format;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
byId('controls').addEventListener('submit', e => e.preventDefault());
choose.addEventListener('change', render);
filter.addEventListener('change', renderFindings);
byId('json').addEventListener('click', () => download('json'));
byId('md').addEventListener('click', () => download('md'));
render();
