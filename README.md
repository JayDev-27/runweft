# Runweft

Compare one JUnit test run with several baselines. See what changed, which reports came back, and what the next developer needs to review.

![Runweft terminal showing report availability, a new failure, mixed history, and a slowdown](docs/assets/runweft-terminal.png)

<details>
<summary>54-column terminal capture</summary>

![Runweft demo in a narrow terminal with wrapped case names and evidence](docs/assets/runweft-narrow.png)

</details>

## Why Runweft

Two JUnit files can show that a test went from green to red. A few comparable runs can show whether the test had previously failed and whether the current run even produced the expected shard. Runweft brings those observations together in a local CLI, with terminal output for triage and a Markdown handoff for a PR or issue.

[Playwright reporters](https://playwright.dev/docs/test-reporters) expose results and merge shards. [junit-delta](https://github.com/nripankadas07/junit-delta) gates changes between two runs, and [Trunk Flaky Tests](https://docs.trunk.io/flaky-tests/get-started) monitors uploaded CI history. Runweft takes a bounded set of files you already have and pairs per-case history with explicit report availability.

## Quick start

Use Node.js 22 or later and npm.

```sh
git clone https://github.com/JayDev-27/runweft.git
cd runweft
npm ci
npm run demo
npm test
```

Install the CLI from the checkout with `npm install --global .`, then run `runweft demo`. The comparison runs offline after installation.

## Static comparison desk

![Static fixture comparison with baseline selection, candidate totals and report coverage](docs/assets/comparison-desk.png)

Run `npm run build` and open `dist/index.html` in a browser. Choose a baseline window, inspect lane coverage, expand case evidence and download the full comparison as JSON or Markdown. The build uses the CLI’s parser, comparison engine and Markdown formatter on the synthetic XML under `examples/`. The browser reads the resulting fixture reports directly from disk.

## Compare your reports

1. Put the reports and a JSON manifest under one directory. Generate a full JUnit report from a runner such as [pytest](https://docs.pytest.org/en/stable/how-to/output.html#creating-junitxml-format-files) or [Node.js](https://nodejs.org/api/test.html#test-reporters).
2. Name each comparable job, platform, or shard as a lane. Give every run exactly one entry per lane. Use a relative path for an available report and `null` for an unavailable one.
3. Run the comparison. Redirect Markdown to a file when handing off a review. Add `--hide-names` to replace suite, class, and case names with stable hashed IDs.

```json
{
  "version": 1,
  "lanes": ["api", "browser"],
  "baseline": [
    {"id": "main-42", "reports": {"api": "42-api.xml", "browser": "42-browser.xml"}},
    {"id": "main-43", "reports": {"api": "43-api.xml", "browser": "43-browser.xml"}}
  ],
  "candidate": {
    "id": "cart-refactor",
    "reports": {"api": "candidate-api.xml", "browser": null}
  }
}
```

```sh
runweft compare manifest.json
runweft compare manifest.json --format markdown --hide-names > handoff.md
runweft compare manifest.json --format json --gate > comparison.json
```

The [complete demo manifest](examples/manifest.json) uses synthetic checkout tests. Try `runweft demo --format markdown` to see the handoff.

## Read the findings

| Finding | Evidence |
| --- | --- |
| New failure | The case failed in the candidate, passed in at least two baselines, and had no previous failure. Every baseline report for the lane contained cases. |
| New test failing | The candidate case failed and was absent from every baseline report in a lane with complete coverage. |
| Mixed baseline / Previously failed | At least one baseline failed. A prior pass earns **Mixed baseline**. |
| Failure needs context | Prior observations or baseline coverage were insufficient to call the failure new. |
| Case absent / Newly skipped | An available candidate report omitted a known case, or the candidate skipped a case with a previously observed pass or failure and no prior skips. |
| Slower | A passing case took at least 100 ms and 25% longer than the median of at least two known passing baseline durations. |
| Now passing | The candidate passed after at least one observed baseline failure. |

When a now-passing case also meets the slowdown thresholds, its recovery finding includes the baseline median and candidate duration.

The report coverage table shows testcase counts or calls out an **empty** or **unavailable** report. Candidate coverage gaps appear once per lane. Prior cases in those lanes lack candidate evidence and stay out of the per-case findings.

By default a successfully generated report exits `0`. With `--gate`, new failures, new failing cases, uncertain failures, case absences, newly skipped cases, and candidate coverage gaps produce exit `1`. Input and usage errors exit `2`. ANSI color follows the terminal and honors `NO_COLOR`.

## Scope and limitations

- The comparison accepts 2–12 baselines, up to 32 lanes, and one UTF-8 JUnit XML file per lane per run. Each XML file can be up to 25 MiB, with up to 200,000 testcase observations across the comparison.
- Identity uses the lane, ordered suite names, class name, and case name. A rename or shard move changes identity. Use consistent suite names, test selection, reporter options, and comparable runners.
- Runweft reads final outcomes from direct `failure`, `error`, or `skipped` elements and optional testcase times in seconds. Duplicate identities, explicit retry elements, and multiple outcome elements require a final-outcome export.
- Mixed history describes the supplied runs. Establishing flakiness or a performance regression requires controlled reruns and comparable environments. Filtered reports can make executed cases look absent.
- Exports omit XML logs, report paths, failure messages, and runner metadata. `--hide-names` pseudonymizes test identities with a deterministic hash. Run and lane labels remain visible.

## Tests

`npm test` covers the CLI and all export modes, a clean and a flagged gate, missing and empty reports, nested XML, timing thresholds, and a comparison built from actual Node.js JUnit exports.

MIT licensed. The demo data and screenshots were created for this project.

## JUnit comparison desk

The original project contains a CLI and terminal captures. The static desk reads three comparison windows generated at build time from the synthetic checkout fixtures. The full window uses the exact inputs of the CLI demo. Lane availability, findings, timing evidence and downloads come from the existing comparison engine and Markdown formatter.

Tight monospace identifiers and ruled rows make report coverage easy to scan. Serif totals and a green summary band give the result a different visual weight from its raw evidence. [Vercel style study](https://styles.refero.design/style/f24daf3a-d43f-4dec-85a9-8ac1d5148a03)

This workflow depends on inspecting case history and copying evidence. Native tables and disclosures provide that interaction on devices with or without a graphics context. [Three.js WebGLRenderer documentation](https://threejs.org/docs/pages/WebGLRenderer.html)

The desk uses system serif, sans and monospace fonts. Its woven mark is CSS. Synthetic JUnit files originate in `examples/`. The static build ships HTML, CSS, JavaScript and fixture data. The CLI keeps its existing package entry points.

## GitHub Pages build

The Pages workflow tests the project and publishes the contents of `dist/` from `main`. Its production build command is `npm run build`. The project site runs under `/runweft/`.
