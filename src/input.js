import { open, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { SaxesParser } from 'saxes';

const MAX_REPORT_BYTES = 25 * 1024 * 1024;
export const MAX_CASES = 200_000;
const lanePattern = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,47}$/;
const runPattern = /^[A-Za-z0-9][A-Za-z0-9_. -]{0,47}$/;
const outcomes = new Set(['failure', 'error', 'skipped']);
const retryElements = new Set(['flakyFailure', 'flakyError', 'rerunFailure', 'rerunError']);

async function readUtf8(file, limit) {
  const handle = await open(file, 'r');
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > limit) {
      throw new Error('Expected a regular file no larger than ' + limit + ' bytes');
    }
    const bytes = Buffer.alloc(info.size + 1);
    let bytesRead = 0;
    while (bytesRead < bytes.length) {
      const read = await handle.read(bytes, bytesRead, bytes.length - bytesRead, bytesRead);
      if (read.bytesRead === 0) break;
      bytesRead += read.bytesRead;
    }
    if (bytesRead !== info.size) throw new Error('Input size changed while reading');
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, bytesRead));
  } finally {
    await handle.close();
  }
}

function name(value, fallback = '') {
  const result = value ?? fallback;
  if (result.length > 1024) throw new Error('Suite or case name exceeds 1024 characters');
  return result;
}

function seconds(value) {
  if (value === undefined || value === '') return null;
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value)) {
    throw new Error('Invalid testcase time');
  }
  const result = Number(value);
  if (!Number.isFinite(result) || result > 365 * 24 * 3600) {
    throw new Error('Testcase time outside supported range');
  }
  return result;
}

export function parseJUnit(xml, remaining = MAX_CASES) {
  const cases = new Map();
  const stack = [];
  const suites = [];
  let current;
  const parser = new SaxesParser({ xmlns: true });

  parser.on('doctype', () => {
    throw new Error('Document types are unsupported');
  });
  parser.on('opentag', ({ local, attributes: attrs }) => {
    const parent = stack.at(-1);
    if (stack.length >= 64) throw new Error('XML nesting exceeds 64 elements');
    if (!parent && local !== 'testsuite' && local !== 'testsuites') {
      throw new Error('Expected a testsuite or testsuites root element');
    }
    if (local === 'testsuite') {
      if (parent && parent !== 'testsuites' && parent !== 'testsuite') {
        throw new Error('Unexpected testsuite parent');
      }
      suites.push(name(attrs.name?.value));
    }
    if (local === 'testcase') {
      if (parent !== 'testsuite' && parent !== 'testsuites') {
        throw new Error('Expected testcase inside testsuite or testsuites');
      }
      const caseName = name(attrs.name?.value);
      if (!caseName.trim()) throw new Error('A testcase is missing its name');
      const identity = [...suites, name(attrs.classname?.value), caseName];
      current = { identity, outcome: 'pass', time: seconds(attrs.time?.value) };
    }
    if (parent === 'testcase' && retryElements.has(local)) {
      throw new Error('Retry-specific case elements are unsupported. Export one final result per case.');
    }
    if (parent === 'testcase' && outcomes.has(local)) {
      if (current.outcome !== 'pass') throw new Error('Multiple outcome elements on one testcase');
      current.outcome = local === 'skipped' ? 'skip' : 'fail';
    }
    stack.push(local);
  });
  parser.on('closetag', ({ local }) => {
    if (local === 'testcase') {
      if (cases.size >= remaining) throw new Error('Comparison exceeds ' + MAX_CASES + ' testcase observations');
      const key = JSON.stringify(current.identity);
      if (cases.has(key)) {
        throw new Error('Duplicate testcase identity. Export one final result per case and lane.');
      }
      cases.set(key, current);
      current = undefined;
    }
    if (local === 'testsuite') suites.pop();
    stack.pop();
  });

  parser.write(xml).close();
  return cases;
}

function checkKeys(value, allowed, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
    Object.keys(value).some((key) => !allowed.includes(key))) {
    throw new Error('Invalid ' + label + '. Expected fields: ' + allowed.join(', '));
  }
}

export async function loadComparison(file) {
  const directory = dirname(await realpath(file));
  const input = JSON.parse(await readUtf8(file, 128 * 1024));
  checkKeys(input, ['version', 'lanes', 'baseline', 'candidate'], 'manifest');
  const { version, lanes, baseline, candidate } = input;
  if (version !== 1) throw new Error('Manifest version must be 1');
  if (!Array.isArray(lanes) || lanes.length < 1 || lanes.length > 32 ||
    !lanes.every((lane) => typeof lane === 'string' && lanePattern.test(lane)) ||
    new Set(lanes).size !== lanes.length) {
    throw new Error('Provide 1–32 unique lane names using letters, digits, periods, underscores or hyphens');
  }
  if (!Array.isArray(baseline) || baseline.length < 2 || baseline.length > 12) {
    throw new Error('Provide 2–12 baseline runs');
  }

  const ids = new Set();
  const usedFiles = new Set();
  let remaining = MAX_CASES;
  async function loadRun(inputRun) {
    checkKeys(inputRun, ['id', 'reports'], 'run');
    const { id, reports } = inputRun;
    if (typeof id !== 'string' || !runPattern.test(id) || id !== id.trim() || ids.has(id)) {
      throw new Error('Each run needs a unique id of 1–48 letters, digits, spaces, periods, underscores or hyphens');
    }
    ids.add(id);
    checkKeys(reports, lanes, 'reports map for ' + id);
    const result = new Map();
    for (const lane of lanes) {
      const path = Object.hasOwn(reports, lane) ? reports[lane] : undefined;
      if (path === null) {
        result.set(lane, null);
        continue;
      }
      if (typeof path !== 'string' || !path.trim() || isAbsolute(path)) {
        throw new Error(id + ' / ' + lane + ': expected a relative report path, or null for unavailable');
      }
      try {
        const filePath = await realpath(resolve(directory, path));
        const fromDirectory = relative(directory, filePath);
        if (!fromDirectory || fromDirectory === '..' || fromDirectory.startsWith('..' + sep) ||
          isAbsolute(fromDirectory)) throw new Error('Report paths must stay inside the manifest directory');
        if (usedFiles.has(filePath)) throw new Error('Each report must have a distinct path');
        usedFiles.add(filePath);
        const cases = parseJUnit(await readUtf8(filePath, MAX_REPORT_BYTES), remaining);
        remaining -= cases.size;
        result.set(lane, cases);
      } catch (error) {
        const reason = ['ENOENT', 'EACCES', 'EPERM', 'EISDIR'].includes(error.code)
          ? 'Report file is missing or unreadable'
          : error.message;
        throw new Error(id + ' / ' + lane + ': ' + reason);
      }
    }
    return { id, reports: result };
  }

  const history = [];
  for (const run of baseline) history.push(await loadRun(run));
  return { lanes, baseline: history, candidate: await loadRun(candidate) };
}
