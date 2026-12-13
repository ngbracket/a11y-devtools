#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import {
  axeVersion,
  diffAgainstBaseline,
  listenerNote,
  parseBaseline,
  parseReport,
  scanPages,
  startDevServer,
  toAcrHtml,
  toAcrMarkdown,
  toHtml,
  toJson,
  toMarkdown,
} from '../dist/report/index.js';

const USAGE = `ngbr-a11y-report — component-attributed a11y scan of a running Angular dev build

Usage:
  ngbr-a11y-report --base <url> --route <path> [--route <path> ...] [options]
  ngbr-a11y-report --serve "<command>" --route <path> [...] [options]
  ngbr-a11y-report --from <report.json> [--out <prefix>] [--format <list>] [--baseline <file>] [--fail-on <impact>]

Options:
  --base <url>       Origin of the running dev server (e.g. http://localhost:4200).
                     With --serve, defaults to http://localhost:4200
  --serve <command>  Start the dev server with this command, wait until --base
                     answers, scan, then stop it — e.g. --serve "npx ng serve".
                     If --base already answers, that server is used as-is
  --serve-timeout <s>
                     Seconds to wait for --serve to answer (default 180).
                     A failed Angular build stops it straight away
  --route <path>     Route to scan; repeat for multiple routes. With 2 or more,
                     routes that share a page title are reported
                     (ngbr/duplicate-page-title); --no-page-titles turns that off
  --from <file>      Don't scan: read a previous run's JSON report (from --out)
                     and write it in the --format(s) asked for — e.g. add an
                     HTML report or ACR worksheet later. --baseline and
                     --fail-on work as usual; the scan options don't apply
  --tags <list>      Comma-separated axe tags to scope the ruleset (e.g. wcag22aa,best-practice)
  --out <prefix>     Write <prefix>.md / .json / .html (default: print Markdown to stdout)
  --format <list>    Comma-separated: md, json, html — or both (= md,json) or all
                     (= md,json,html). Default: both when --out is set.
                     Also: acr (<prefix>.acr.html) and acr-md (<prefix>.acr.md) —
                     an evaluation worksheet by WCAG 2.2 A/AA criterion, as input
                     to a VPAT/ACR. Not a conformance report
  --wait <ms>        Settle time after load before scanning (default 1500)
  --fail-on <impact> Exit non-zero if any finding is at/above impact
                     (minor | moderate | serious | critical) — for CI gating.
                     With --baseline, only NEW findings count
  --baseline <file>  Compare with a previous run's JSON report (from --out) and
                     mark what's new, fixed and unchanged — so CI can fail only
                     on regressions while known issues are worked down
  --framework-prefixes <list>
                     Comma-separated component-name prefixes to treat as
                     third-party UI primitives to walk past during attribution
                     (default: Ngbr,Nb,Mat,Cdk,Mdc). e.g. Nb,Mat,Nz,Clr,Ion
  --no-skip-primitives
                     Attribute to the immediate owner (skip nothing) — use when
                     scanning a component library's own code
  --keyboard         Also run the keyboard layer: heuristic ngbr/* findings for
                     keyboard-unreachable controls, click-without-keyboard
                     handlers, and visual-vs-tab-order mismatches
  --focus-traps      Also walk each route with real Tab presses to find keyboard
                     traps — focus that cycles inside part of the page and
                     never moves on (ngbr/focus-trap). Runs after the scan
  --focus-indicators Also press Tab through each route and measure every tab
                     stop's focus indicator from screenshots: no visible change,
                     or a change under 3:1 (ngbr/focus-indicator-contrast)
  --walkthrough      Also list each route's tab order with every stop's computed
                     role, name, states and component (an approximation, not
                     any one screen reader's output)
  --navigation       Also move between the routes inside the app, in the order
                     given, by focusing a link and pressing Enter (or with
                     history.pushState when there's no link). Records where
                     focus went and reports focus left on the page body
                     (ngbr/focus-lost-on-navigation). Needs 2 or more routes
  --no-page-titles   Don't compare page titles across routes
                     (ngbr/duplicate-page-title)
  --no-id-references Don't report aria-labelledby or aria-describedby that
                     name a missing id (ngbr/missing-id-reference)
  --no-input-purpose Don't report name, email, phone and address fields with
                     no autocomplete (ngbr/missing-autocomplete)
  --color-scheme <s> light | dark | both — scan with the browser emulating that
                     prefers-color-scheme (default light). "both" scans each
                     route twice; dark pages list only issues light doesn't have
  --dark-class <name>
                     Dark theme toggled by a class: add it to <html> for the
                     dark pass (e.g. dark, dark-theme). Implies --color-scheme both
  --dark-attribute <name=value>
                     Dark theme toggled by an attribute on <html>, e.g.
                     data-bs-theme=dark. Implies --color-scheme both
  --headed           Launch a visible browser (debugging)
  -h, --help         Show this help
`;

const IMPACT_RANK = { minor: 1, moderate: 2, serious: 3, critical: 4 };

function parseArgs(argv) {
  const opts = { routes: [], format: 'both' };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => argv[++i];
    switch (arg) {
      case '--base': opts.base = next(); break;
      case '--serve': opts.serve = next(); break;
      case '--serve-timeout': opts.serveTimeout = Number(next()); break;
      case '--route': opts.routes.push(next()); break;
      case '--from': opts.from = next(); break;
      case '--tags': opts.tags = next().split(',').map((s) => s.trim()).filter(Boolean); break;
      case '--out': opts.out = next(); break;
      case '--format': opts.format = next(); break;
      case '--wait': opts.wait = Number(next()); break;
      case '--fail-on': opts.failOn = next(); break;
      case '--baseline': opts.baseline = next(); break;
      case '--framework-prefixes':
        opts.frameworkPrefixes = next().split(',').map((s) => s.trim()).filter(Boolean);
        break;
      case '--no-skip-primitives': opts.frameworkPrefixes = []; break;
      case '--keyboard': opts.keyboard = true; break;
      case '--focus-traps': opts.focusTraps = true; break;
      case '--walkthrough': opts.walkthrough = true; break;
      case '--focus-indicators': opts.focusIndicators = true; break;
      case '--navigation': opts.navigation = true; break;
      case '--no-page-titles': opts.pageTitles = false; break;
      case '--no-id-references': opts.idReferences = false; break;
      case '--no-input-purpose': opts.inputPurpose = false; break;
      case '--color-scheme': opts.colorScheme = next(); break;
      case '--dark-class': opts.darkClass = next(); break;
      case '--dark-attribute': opts.darkAttribute = next(); break;
      case '--headed': opts.headed = true; break;
      case '-h': case '--help': opts.help = true; break;
      default: console.error(`Unknown argument: ${arg}\n`); opts.help = true;
    }
  }
  return opts;
}

const opts = parseArgs(process.argv.slice(2));

// Options that only mean something when scanning — refused with --from, rather
// than silently ignored.
const SCAN_ONLY = {
  base: '--base', serve: '--serve', serveTimeout: '--serve-timeout', routes: '--route', tags: '--tags',
  wait: '--wait', frameworkPrefixes: '--framework-prefixes / --no-skip-primitives', keyboard: '--keyboard',
  focusTraps: '--focus-traps', walkthrough: '--walkthrough', focusIndicators: '--focus-indicators', navigation: '--navigation', pageTitles: '--no-page-titles', idReferences: '--no-id-references', inputPurpose: '--no-input-purpose', colorScheme: '--color-scheme', darkClass: '--dark-class',
  darkAttribute: '--dark-attribute', headed: '--headed',
};
if (opts.from && !opts.help) {
  const clash = Object.keys(SCAN_ONLY).filter((k) => (k === 'routes' ? opts.routes.length > 0 : opts[k] !== undefined));
  if (clash.length > 0) {
    process.stderr.write(
      `--from re-renders a saved report without scanning, so ${clash.map((k) => SCAN_ONLY[k]).join(', ')} can't be used with it.\n`,
    );
    process.exit(2);
  }
}

// After the --from check, so --serve alone isn't reported as --base too.
if (opts.serve && !opts.base) opts.base = 'http://localhost:4200';

if (opts.help || (!opts.from && (!opts.base || opts.routes.length === 0))) {
  process.stderr.write(USAGE);
  process.exit(opts.help ? 0 : 1);
}

const FORMATS = {
  md: ['md'],
  json: ['json'],
  html: ['html'],
  both: ['md', 'json'],
  all: ['md', 'json', 'html'],
  acr: ['acr'],
  'acr-md': ['acr-md'],
};
const formats = new Set();
for (const name of String(opts.format).split(',').map((s) => s.trim()).filter(Boolean)) {
  if (!FORMATS[name]) {
    process.stderr.write(`Invalid --format "${name}" (use md, json, html, both, all, acr or acr-md)\n`);
    process.exit(2);
  }
  FORMATS[name].forEach((f) => formats.add(f));
}
if (!opts.out && (formats.has('acr') || formats.has('acr-md'))) {
  process.stderr.write('--format acr / acr-md writes a file: add --out <prefix>\n');
  process.exit(2);
}

if (opts.navigation && opts.routes.length < 2) {
  process.stderr.write('--navigation moves from one route to the next: give 2 or more --route\n');
  process.exit(2);
}

if (opts.colorScheme && !['light', 'dark', 'both'].includes(opts.colorScheme)) {
  process.stderr.write(`Invalid --color-scheme "${opts.colorScheme}" (use light, dark or both)\n`);
  process.exit(2);
}
let darkAttribute;
if (opts.darkAttribute) {
  const eq = opts.darkAttribute.indexOf('=');
  if (eq <= 0) {
    process.stderr.write(`Invalid --dark-attribute "${opts.darkAttribute}" (use name=value, e.g. data-bs-theme=dark)\n`);
    process.exit(2);
  }
  darkAttribute = { name: opts.darkAttribute.slice(0, eq), value: opts.darkAttribute.slice(eq + 1) };
}

let saved;
if (opts.from) {
  try {
    saved = parseReport(readFileSync(opts.from, 'utf8'));
  } catch (err) {
    process.stderr.write(`Can't use --from ${opts.from}: ${err.message}\n`);
    process.exit(2);
  }
  if (formats.has('acr') || formats.has('acr-md')) {
    // The worksheet lists which rules checked each criterion from the installed
    // axe-core, so say when that isn't the version the scan ran.
    if (!saved.checks) {
      process.stderr.write(
        `Note: ${opts.from} doesn't record what was checked (reports from before 0.14.0 don't), so the worksheet counts a rule as run only where it found something.\n`,
      );
    } else if (saved.checks.axeVersion !== axeVersion()) {
      process.stderr.write(
        `Note: the scan ran axe-core ${saved.checks.axeVersion}; the worksheet's rule lists come from the installed axe-core ${axeVersion()}.\n`,
      );
    }
  }
}

// Read the baseline before the (slow) scan, so a bad path fails fast.
let baseline;
if (opts.baseline) {
  try {
    baseline = parseBaseline(readFileSync(opts.baseline, 'utf8'));
  } catch (err) {
    process.stderr.write(`Can't use --baseline ${opts.baseline}: ${err.message}\n`);
    process.exit(2);
  }
}

if (opts.serveTimeout !== undefined && !(opts.serveTimeout > 0)) {
  process.stderr.write('Invalid --serve-timeout (use a number of seconds, e.g. 300)\n');
  process.exit(2);
}

let server;
if (opts.serve) {
  process.stderr.write(`Starting dev server: ${opts.serve}\n`);
  try {
    server = await startDevServer({
      command: opts.serve,
      url: opts.base,
      timeoutMs: opts.serveTimeout === undefined ? undefined : opts.serveTimeout * 1000,
    });
  } catch (err) {
    process.stderr.write(`${err.message}\n`);
    process.exit(2);
  }
  process.stderr.write(
    server.reused
      ? `${opts.base} is already serving; scanning that (nothing started).\n`
      : `Dev server is up at ${opts.base}.\n`,
  );
}

let report = saved;
if (!report) {
  try {
    report = await scanPages({
      baseUrl: opts.base,
      routes: opts.routes,
      tags: opts.tags,
      waitMs: opts.wait,
      headed: opts.headed,
      frameworkPrefixes: opts.frameworkPrefixes,
      keyboard: opts.keyboard,
      focusTraps: opts.focusTraps,
      walkthrough: opts.walkthrough,
      focusIndicators: opts.focusIndicators,
      navigation: opts.navigation,
      pageTitles: opts.pageTitles,
      idReferences: opts.idReferences,
      inputPurpose: opts.inputPurpose,
      colorScheme: opts.colorScheme,
      darkClass: opts.darkClass,
      darkAttribute,
    });
  } finally {
    if (server && !server.reused) {
      await server.stop();
      process.stderr.write('Stopped the dev server.\n');
    }
  }
}

const allFindings = report.pages.flatMap((p) => p.findings);
process.stderr.write(
  saved
    ? `Read ${report.pages.length} route(s) · ${allFindings.length} node-instance(s) from ${opts.from} (scanned ${report.generatedAt}).\n`
    : `Scanned ${report.pages.length} route(s) · ${allFindings.length} node-instance(s).\n`,
);
const diff = baseline ? diffAgainstBaseline(report, baseline) : undefined;
if (diff) {
  process.stderr.write(
    `Compared with baseline: ${diff.added.length} new · ${diff.fixed.length} fixed · ${diff.unchanged} unchanged.\n`,
  );
}
if (allFindings.length > 0 && allFindings.every((f) => f.component === null)) {
  process.stderr.write(
    'Note: no component attribution (window.ng absent) — is this a production build? Report mode names components only against a dev build.\n',
  );
}
const listeners = listenerNote(report.checks);
if (listeners) process.stderr.write(`Note: ${listeners}\n`);

if (!opts.out) {
  process.stdout.write(toMarkdown(report, diff) + '\n');
} else {
  const render = {
    md: [toMarkdown, 'md'],
    json: [toJson, 'json'],
    html: [toHtml, 'html'],
    acr: [(r) => toAcrHtml(r), 'acr.html'],
    'acr-md': [(r) => toAcrMarkdown(r), 'acr.md'],
  };
  for (const format of formats) {
    const [fn, ext] = render[format];
    writeFileSync(`${opts.out}.${ext}`, fn(report, diff));
    process.stderr.write(`Wrote ${opts.out}.${ext}\n`);
  }
}

if (opts.failOn) {
  const threshold = IMPACT_RANK[opts.failOn];
  if (!threshold) {
    process.stderr.write(`Invalid --fail-on "${opts.failOn}" (use minor|moderate|serious|critical)\n`);
    process.exit(2);
  }
  // With a baseline, only regressions fail the gate; known issues don't.
  const gated = diff ? diff.added.map((a) => a.finding) : allFindings;
  const worst = gated.reduce((max, f) => Math.max(max, IMPACT_RANK[f.impact] ?? 0), 0);
  if (worst >= threshold) {
    const which = diff ? 'new violation(s)' : 'violation(s)';
    process.stderr.write(`Failing: found ${which} at or above "${opts.failOn}".\n`);
    process.exit(1);
  }
}
