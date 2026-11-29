import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { compareRuns, labels } from '../src/compare.js';
import { renderMarkdown } from '../src/display.js';
import { loadComparison } from '../src/input.js';

const dist = new URL('../dist/', import.meta.url);
const fixture = await loadComparison(fileURLToPath(new URL('../examples/manifest.json', import.meta.url)));
const windows = [fixture.baseline, fixture.baseline.slice(0, 2), fixture.baseline.slice(-2)];
const comparisons = windows.map(baseline => {
  const report = compareRuns({ ...fixture, baseline });
  return { report, markdown: renderMarkdown(report) };
});

await mkdir(dist, { recursive: true });
for (const file of ['index.html', 'desk.css', 'desk.js']) {
  await copyFile(new URL(file, import.meta.url), new URL(file, dist));
}
await copyFile(new URL('../LICENSE', import.meta.url), new URL('LICENSE', dist));
await writeFile(new URL('fixture.js', dist),
  'const fixtureDesk = ' + JSON.stringify({ labels, comparisons }) + ';\n');
