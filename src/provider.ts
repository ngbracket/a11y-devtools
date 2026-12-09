import {
  ApplicationRef,
  DestroyRef,
  type EnvironmentProviders,
  inject,
  isDevMode,
  makeEnvironmentProviders,
  provideEnvironmentInitializer,
} from '@angular/core';
import type { RunOptions as AxeRunOptions } from 'axe-core';
import { debounceTime, filter } from 'rxjs';
import { runA11yScan } from './runner.js';
import type { Logger } from './report.js';
import { createOverlay, OVERLAY_ATTR } from './overlay.js';
import { tabSequence } from './keyboard/tab-sequence.js';
import { describeElement } from './keyboard/accname.js';
import { resolveOwningComponentName } from './attribution.js';
import {
  createTogglePill,
  DEFAULT_TOGGLE_SHORTCUT,
  matchesShortcut,
  parseShortcut,
  readStoredEnabled,
  writeStoredEnabled,
  type PillPosition,
} from './toggle.js';
import {
  componentCounts,
  readStoredSettings,
  resolveSettings,
  visibleFindings,
  worstImpact,
  writeStoredSettings,
  type DevtoolsSettings,
  type MinImpact,
  type OverlayLayers,
} from './settings.js';
import type { A11yFinding } from './scan.js';
import type { PageReport } from './report/format.js';
import { findingKey } from './report/baseline.js';
import {
  createFocusLossProbe,
  describeNavigation,
  type FocusLossProbe,
  type NavigationRecord,
} from './navigation/focus-loss.js';

export interface A11yDevtoolsOptions {
  /** Element/Document to scan. Defaults to `document`. */
  root?: () => Element | Document;
  /** Log grouped findings to the console. Default true. */
  log?: boolean;
  /** Sink for reporting; defaults to `console`. */
  logger?: Logger;
  /** Draw an in-app visual overlay over each flagged node. Default false. */
  overlay?: boolean;
  /** Quiet window after stabilization before scanning. Default 500ms. */
  debounceMs?: number;
  /**
   * Restrict the scan to specific axe tags, e.g. `['wcag22aa']` or
   * `['wcag21aa', 'best-practice']`. Omit to run axe-core's default ruleset —
   * the machine-testable rules across WCAG 2.0/2.1/2.2 (Levels A & AA) plus axe's
   * best-practice rules. (For finer control, call `runA11yScan`/`scan` with full
   * axe run options.)
   */
  tags?: string[];
  /**
   * Component-name prefixes treated as third-party UI primitives to walk past
   * during attribution. Defaults to `Ngbr`/`Nb`/`Mat`/`Cdk`/`Mdc`. Add others
   * (e.g. `Nz`/`Clr`/`Ion`), or pass a list without your own prefix, or `[]` to
   * attribute to the immediate owner — useful when auditing a component
   * library's own code.
   */
  frameworkPrefixes?: readonly string[];
  /**
   * Turn on the **keyboard layer** — the ~2/3 of accessibility axe can't test.
   * Adds heuristic `ngbr/*` findings (keyboard-unreachable controls,
   * click-without-keyboard handlers, hover-only content, drag and drop with no
   * keyboard way, tab-order mismatches)
   * to the report, and,
   * when `overlay` is on, draws the numbered tab-order path over the page.
   * Default false.
   */
  keyboard?: boolean;
  /**
   * Report an `aria-labelledby` or `aria-describedby` that names an id with no
   * element (`ngbr/missing-id-reference`). Runs whether `keyboard` is on or
   * not. Default true.
   */
  idReferences?: boolean;
  /**
   * Report a field that looks like it asks for the user's name, email, phone
   * number or address and has no `autocomplete` (`ngbr/missing-autocomplete`).
   * Runs whether `keyboard` is on or not. Default true.
   */
  inputPurpose?: boolean;
  /**
   * Start switched on. Default true. Only used when the developer hasn't toggled
   * it yet: once they switch it on or off (pill or shortcut), that choice is
   * remembered in `localStorage` and wins over this default on reload.
   */
  enabled?: boolean;
  /**
   * Show the on/off pill. Default `'bottom-left'`; pass another corner to move
   * it, or `false` to hide it (the shortcut still works). Developers can also
   * move it from the pill's menu (Corner); that choice is remembered in
   * `localStorage` and wins over this default on reload.
   */
  pill?: PillPosition | false;
  /**
   * Keyboard shortcut that turns the devtools on/off. Default `'Alt+Shift+A'`.
   * Modifiers: `Alt`, `Shift`, `Ctrl`, `Meta`. Pass `false` to disable it.
   */
  shortcut?: string | false;
  /**
   * What the overlay draws by default. Developers can change each from the
   * pill's menu; their choice is remembered and wins over these defaults.
   * Defaults: `highlights: true`; `tabOrder` and `focusPreview` follow `keyboard`.
   */
  layers?: Partial<OverlayLayers>;
  /**
   * Lowest severity drawn on the page by default: `'minor'` (everything),
   * `'moderate'`, `'serious'` or `'critical'`. The console still logs every
   * issue. Developers can change it from the pill's menu. Default `'minor'`.
   */
  minImpact?: MinImpact;
  /**
   * Watch for focus lost between scans: a route change, or an `@if` / `@for`
   * re-render, that removes the focused element and leaves focus on the page
   * body. Reported as `ngbr/focus-lost-on-navigation` and
   * `ngbr/focus-lost-on-rerender`, and each route change is listed in the
   * pill's menu. Default: follows `keyboard`.
   */
  navigation?: boolean;
  /**
   * Where focus is expected to go after a route change, as a CSS selector. Only
   * labels the route-change list ("focus on the target" or elsewhere); focus
   * left on the page body is the only finding. Default `'main, [role="main"], h1'`.
   */
  focusTarget?: string;
}

/**
 * Dev-only in-app accessibility auditing. Rescans whenever the application
 * settles (zoneless-aware, via `ApplicationRef.isStable`) and reports each
 * violation against the component that rendered it.
 *
 * In production this is a no-op and axe-core is never loaded. The Angular CLI
 * replaces `ngDevMode` with `false` in production builds, so the check below is
 * constant and the bundler drops the whole implementation — about 0.3 KB is
 * left, even when the provider is called unconditionally.
 */
export function provideA11yDevtools(options: A11yDevtoolsOptions = {}): EnvironmentProviders {
  // In an Angular production build `ngDevMode` is the constant `false`, so this
  // folds to the empty branch and `devtoolsProviders` (overlay, pill, menu,
  // scanning) is never referenced and gets tree-shaken. Keep it a ternary:
  // bundlers fold a constant conditional expression before tree-shaking, but not
  // an `if (…) return` followed by more code.
  return typeof ngDevMode !== 'undefined' && !ngDevMode
    ? makeEnvironmentProviders([])
    : devtoolsProviders(options);
}

function devtoolsProviders(options: A11yDevtoolsOptions): EnvironmentProviders {
  if (!isDevMode()) {
    return makeEnvironmentProviders([]);
  }

  const {
    root,
    log = true,
    logger,
    overlay = false,
    debounceMs = 500,
    tags,
    frameworkPrefixes,
    keyboard = false,
    idReferences = true,
    inputPurpose = true,
    enabled: enabledByDefault = true,
    pill = 'bottom-left',
    shortcut: shortcutText = DEFAULT_TOGGLE_SHORTCUT,
    layers = {},
    minImpact = 'minor',
    navigation = keyboard,
    focusTarget,
  } = options;
  const defaultSettings: DevtoolsSettings = {
    highlights: layers.highlights ?? true,
    tabOrder: layers.tabOrder ?? keyboard,
    focusPreview: layers.focusPreview ?? keyboard,
    minImpact,
    corner: pill || 'bottom-left',
  };
  const axe: AxeRunOptions | undefined = tags
    ? { runOnly: { type: 'tag', values: tags } }
    : undefined;

  return makeEnvironmentProviders([
    provideEnvironmentInitializer(() => {
      const appRef = inject(ApplicationRef);
      const destroyRef = inject(DestroyRef);

      const overlayView = overlay ? createOverlay() : undefined;
      // The Focus preview card sits bottom-right; move it left when the pill does.
      const axPanelSide = (corner: PillPosition | undefined): 'left' | 'right' =>
        corner === 'bottom-right' ? 'left' : 'right';

      // On/off switch. Off = no scanning and nothing drawn, so it costs nothing
      // while hidden. The developer's last choice is remembered per origin.
      const storage = safeLocalStorage();
      let enabled = readStoredEnabled(storage) ?? enabledByDefault;
      const shortcut = shortcutText ? parseShortcut(shortcutText) : null;

      // What's drawn: the app's defaults, overridden by the developer's menu choices.
      let settings = resolveSettings(defaultSettings, readStoredSettings(storage));
      if (pill) overlayView?.setAxPanelSide(axPanelSide(settings.corner ?? pill));

      // The latest findings, kept so a settings change redraws without a rescan,
      // and the latest findings per route visited, for the downloadable report.
      let lastFindings: A11yFinding[] = [];
      const visited = new Map<string, PageReport>();
      // Findings the focus-loss probe reports as they happen, per route. A scan
      // replaces lastFindings, so these are kept apart and added on top.
      const eventFindings = new Map<string, A11yFinding[]>();
      const routeChanges: NavigationRecord[] = [];
      const currentRoute = (): string => location.pathname + location.search;
      /** The last scan's findings plus the probe's findings for the current route. */
      const pageFindings = (): A11yFinding[] => [...lastFindings, ...(eventFindings.get(currentRoute()) ?? [])];

      // Show one component's issues only (null: all). Not remembered, and reset
      // on a route change: the components change from page to page.
      let componentFilter: string | null = null;
      let lastPath: string | undefined;

      /** Draw (or clear) each overlay layer from the last scan and the settings. */
      function draw(): void {
        const all = pageFindings();
        const matching = visibleFindings(all, settings.minImpact, componentFilter);
        const shown = settings.highlights ? matching : [];
        pillView?.setStatus({
          found: all.length,
          shown: shown.length,
          pages: visited.size,
          matching: matching.length,
          worst: worstImpact(matching),
          // Counted at the chosen severity, so an option's count matches the badge.
          components: componentCounts(visibleFindings(all, settings.minImpact)),
          component: componentFilter,
          routeChanges: routeChanges.slice(-5).reverse().map(describeNavigation),
        });
        if (!overlayView) return;
        if (!enabled) {
          overlayView.clear();
          overlayView.clearTabOrder();
          overlayView.renderAxPanel(null);
          return;
        }
        if (settings.highlights) overlayView.render(shown);
        else overlayView.clear();
        if (settings.tabOrder) {
          overlayView.renderTabOrder(tabSequence(root?.() ?? document, { frameworkPrefixes }));
        } else {
          overlayView.clearTabOrder();
        }
        if (!settings.focusPreview) overlayView.renderAxPanel(null);
      }

      /**
       * On turning the preview (or the tool) on, describe what's already focused —
       * or, when focus is in our own pill menu (the toggle was just clicked), the
       * page control that had focus before it.
       */
      function previewCurrentFocus(): void {
        const active = document.activeElement;
        const ours = active instanceof Element && active.closest(`[${OVERLAY_ATTR}]`);
        previewFocus(ours ? (lastPageFocus?.isConnected ? lastPageFocus : null) : active);
      }

      const setEnabled = (next: boolean): void => {
        if (next === enabled) return;
        enabled = next;
        writeStoredEnabled(storage, enabled);
        pillView?.setEnabled(enabled);
        setProbe(enabled);
        if (enabled) {
          scanNow(); // don't wait for the app's next stable moment
          previewCurrentFocus();
        } else {
          draw();
        }
      };

      const setSettings = (next: DevtoolsSettings): void => {
        const previewTurnedOn = next.focusPreview && !settings.focusPreview;
        if (next.corner && next.corner !== settings.corner) {
          pillView?.setPosition(next.corner);
          overlayView?.setAxPanelSide(axPanelSide(next.corner));
        }
        settings = next;
        writeStoredSettings(storage, settings, defaultSettings);
        draw();
        if (previewTurnedOn) previewCurrentFocus();
      };

      const downloadReport = (): void => {
        import('./report/html.js')
          .then(({ toHtml }) => {
            const html = toHtml({ generatedAt: new Date().toISOString(), pages: [...visited.values()] });
            const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
            const link = document.createElement('a');
            link.href = url;
            link.download = `a11y-report-${new Date().toISOString().slice(0, 10)}.html`;
            link.setAttribute(OVERLAY_ATTR, '');
            document.body.appendChild(link);
            link.click();
            link.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
          })
          .catch(() => undefined);
      };

      // The settings menu needs the overlay: without it there's nothing to show or hide.
      const pillView = pill
        ? createTogglePill({
            enabled,
            onToggle: setEnabled,
            shortcut,
            // A corner picked from the menu wins over the configured one. Without
            // the overlay there's no menu to move it back, so use the option.
            position: overlayView ? (settings.corner ?? pill) : pill,
            menu: overlayView
              ? {
                  settings,
                  onChange: setSettings,
                  onDownload: downloadReport,
                  onComponentChange: (component) => {
                    componentFilter = component;
                    draw();
                  },
                }
              : undefined,
          })
        : undefined;

      let onKeyDown: ((event: KeyboardEvent) => void) | undefined;
      if (shortcut) {
        onKeyDown = (event: KeyboardEvent) => {
          if (!matchesShortcut(event, shortcut)) return;
          event.preventDefault();
          setEnabled(!enabled);
        };
        document.addEventListener('keydown', onKeyDown, true);
      }

      // Keyboard & Focus Mode, part C: a focus-follow accessibility-tree preview.
      // As the user Tabs, show the focused control's computed role/name/state —
      // the ~2/3 axe can't test — attributed to its component. Needs the visual
      // overlay; shown while the Focus preview setting is on.
      let onFocusIn: ((event: FocusEvent) => void) | undefined;
      // The last page control (not our own UI) that had focus, for previewCurrentFocus.
      let lastPageFocus: Element | undefined;
      if (overlayView) {
        onFocusIn = (event: FocusEvent) => {
          const el = event.target;
          if (el instanceof Element && !el.closest(`[${OVERLAY_ATTR}]`)) lastPageFocus = el;
          previewFocus(el);
        };
        document.addEventListener('focusin', onFocusIn, true);
      }

      // Bumped on every preview request, so only the latest focus is described.
      let previewGen = 0;

      /** Show the Focus preview card for `el`, unless it's our own UI or the page body. */
      function previewFocus(el: EventTarget | null): void {
        if (!overlayView || !enabled || !settings.focusPreview) return;
        if (!(el instanceof Element) || el === document.body || el === document.documentElement) return;
        if (el.closest(`[${OVERLAY_ATTR}]`)) return; // skip our own UI
        const gen = ++previewGen;
        const stale = () => gen !== previewGen || !enabled || !settings.focusPreview;
        // axe can't build an accname tree while a scan has it set up, so wait
        // until no scan is running rather than show an empty name.
        scansIdle()
          .then(() => (stale() || !el.isConnected ? null : describeElement(el)))
          .then((desc) => {
            if (!desc || stale()) return; // focus moved on, or switched off while waiting
            overlayView.renderAxPanel({
              ...desc,
              component: resolveOwningComponentName(el, frameworkPrefixes),
              tag: el.tagName.toLowerCase(),
            });
          })
          .catch(() => undefined);
      }

      let currentScan: Promise<unknown> | undefined;
      let rescanQueued = false;

      /**
       * Resolves once no scan is running (a queued rescan starts as one ends).
       * Gives up after a few back-to-back scans, so an app that keeps re-settling
       * can't hold the preview back for ever.
       */
      async function scansIdle(): Promise<void> {
        for (let waits = 0; currentScan && waits < 3; waits++) await currentScan;
      }
      function scanNow(): void {
        if (!enabled) return;
        if (currentScan) {
          rescanQueued = true; // don't stack scans; run one more when this finishes
          return;
        }
        currentScan = runA11yScan(root?.(), { log, logger, axe, frameworkPrefixes, keyboard, idReferences, inputPurpose })
          .then((findings) => {
            if (!enabled) return; // switched off mid-scan: draw nothing
            lastFindings = findings;
            const route = location.pathname + location.search;
            // A new path is a new page; a query-string change (?page=2) keeps the filter.
            if (lastPath !== undefined && location.pathname !== lastPath) componentFilter = null;
            lastPath = location.pathname;
            // Label by route: a single-page app usually keeps one title on every route.
            visited.set(route, {
              label: route,
              url: location.href,
              findings: [...findings, ...(eventFindings.get(route) ?? [])],
            });
            draw();
          })
          .catch(() => undefined)
          .finally(() => {
            currentScan = undefined;
            if (rescanQueued) {
              rescanQueued = false;
              scanNow();
            }
          });
      }

      // Some top-layer changes happen outside Angular, so the app never becomes
      // "unstable" and no rescan follows: Escape closing a native <dialog>, or a
      // popover toggled by the browser. Rescan after those too (our own layers'
      // toggles excepted).
      let topLayerTimer: ReturnType<typeof setTimeout> | undefined;
      const onTopLayerChange = (event: Event): void => {
        const target = event.target;
        if (target instanceof Element && target.hasAttribute(OVERLAY_ATTR)) return;
        clearTimeout(topLayerTimer);
        topLayerTimer = setTimeout(scanNow, debounceMs);
      };
      document.addEventListener('close', onTopLayerChange, true);
      document.addEventListener('toggle', onTopLayerChange, true);

      // Focus lost between scans. Runs only while the tool is on, so off costs nothing.
      let probe: FocusLossProbe | undefined;
      function onProbeFinding(finding: A11yFinding, route: string): void {
        const list = eventFindings.get(route) ?? [];
        const key = findingKey(route, finding);
        if (list.some((f) => findingKey(route, f) === key)) return; // seen already
        list.push(finding);
        eventFindings.set(route, list);
        const page = visited.get(route);
        if (page) visited.set(route, { ...page, findings: [...page.findings, finding] });
        else visited.set(route, { label: route, url: location.href, findings: [finding] });
        if (log) {
          (logger ?? console).warn(
            `♿ ${finding.component ?? 'unknown component'} · ${finding.impact} · ${finding.id}: ${finding.help}`,
            `\n  ${finding.target}\n  ${finding.helpUrl}`,
          );
        }
        draw();
      }
      function onRouteChange(record: NavigationRecord): void {
        routeChanges.push(record);
        if (routeChanges.length > 20) routeChanges.shift();
        if (log) (logger ?? console).info(`♿ a11y-devtools: route change ${describeNavigation(record)}`);
        draw();
      }
      function setProbe(on: boolean): void {
        if (!navigation) return;
        if (on && !probe) {
          probe = createFocusLossProbe(document, {
            frameworkPrefixes,
            focusTarget,
            onFinding: onProbeFinding,
            onNavigation: onRouteChange,
          });
        } else if (!on && probe) {
          probe.stop();
          probe = undefined;
        }
      }
      setProbe(enabled);

      // The probe checks for a route change as soon as the app settles, before
      // the scan's quiet window.
      const probeSubscription = appRef.isStable
        .pipe(filter((stable) => stable))
        .subscribe(() => probe?.notifyStable());

      const subscription = appRef.isStable
        .pipe(
          filter((stable) => stable),
          debounceTime(debounceMs),
        )
        .subscribe(scanNow);

      destroyRef.onDestroy(() => {
        subscription.unsubscribe();
        probeSubscription.unsubscribe();
        probe?.stop();
        if (onFocusIn) document.removeEventListener('focusin', onFocusIn, true);
        if (onKeyDown) document.removeEventListener('keydown', onKeyDown, true);
        document.removeEventListener('close', onTopLayerChange, true);
        document.removeEventListener('toggle', onTopLayerChange, true);
        clearTimeout(topLayerTimer);
        pillView?.destroy();
        overlayView?.destroy();
      });
    }),
  ]);
}

/** `window.localStorage`, or undefined where reading it throws (blocked storage). */
function safeLocalStorage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}
