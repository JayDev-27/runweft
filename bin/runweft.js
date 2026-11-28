#!/usr/bin/env node
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { compareRuns } from '../src/compare.js';
import { renderMarkdown, renderTerminal } from '../src/display.js';
import { loadComparison } from '../src/input.js';

const help = [
  'Runweft · Compare a JUnit run with several baselines',
  '',
  '  runweft demo [options]',
  '  runweft compare <manifest.json> [options]',
  '',
  '  --format terminal|markdown|json   Choose an output format (default: terminal)',
  '  --hide-names                      Replace suite, class and case names with stable IDs',
  '  --gate                            Exit 1 on flagged findings or candidate coverage gaps',
  '  --help, -h                        Show this help',
  '',
].join('\n');

async function main() {
  const { values, positionals } = parseArgs({
    options: {
      format: { type: 'string', default: 'terminal' },
      'hide-names': { type: 'boolean' },
      gate: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
    allowPositionals: true,
  });
  const [command, manifest] = positionals;
  if (values.help || !command) {
    process.stdout.write(help);
    return;
  }
  const demo = command === 'demo' && positionals.length === 1;
  if (!demo && (command !== 'compare' || positionals.length !== 2)) {
    throw new Error('Use runweft demo or runweft compare <manifest.json>. See --help.');
  }
  const format = values.format;
  if (!['terminal', 'markdown', 'json'].includes(format)) {
    throw new Error('Expected --format terminal, markdown or json');
  }
  const path = demo ? fileURLToPath(new URL('../examples/manifest.json', import.meta.url)) : resolve(manifest);
  const data = compareRuns(await loadComparison(path), { hideNames: values['hide-names'] });
  const color = process.env.NO_COLOR === undefined &&
    (process.env.FORCE_COLOR !== undefined ? process.env.FORCE_COLOR !== '0' : Boolean(process.stdout.isTTY));
  const output = format === 'json' ? JSON.stringify(data, null, 2) + '\n' :
    format === 'markdown' ? renderMarkdown(data) :
      renderTerminal(data, { color, columns: process.stdout.columns });
  process.stdout.write(output);
  if (values.gate && (data.gate.findings || data.gate.coverageGaps)) process.exitCode = 1;
}

process.stdout.on('error', (error) => {
  if (error.code === 'EPIPE') return;
  throw error;
});

try {
  await main();
} catch (error) {
  process.stderr.write('runweft: ' + String(error.message).replace(/[\p{Cc}\p{Cf}]/gu, ' ') + '\n');
  process.exitCode = 2;
}
