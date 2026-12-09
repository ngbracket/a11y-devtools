import { CORNERS, IMPACTS, type DevtoolsSettings, type MinImpact } from './settings.js';
import type { PillPosition } from './toggle.js';

export interface PillMenuOptions {
  /** Current settings; the menu reflects them and reports changes. */
  settings: DevtoolsSettings;
  onChange: (settings: DevtoolsSettings) => void;
  /** Download the report for the pages visited so far. */
  onDownload: () => void;
  /** Show only one component's issues (`null`: every component). */
  onComponentChange?: (component: string | null) => void;
  /** Open the panel above the button (pill at the bottom) or below it. */
  opensUp: boolean;
  /** Align the panel's left edge (pill on the left) or right edge. */
  alignLeft: boolean;
}

export interface PillMenuStatus {
  /** Findings on the current page. */
  found: number;
  /** How many of those are drawn, after the severity filter. */
  shown: number;
  /** Pages recorded for the report. */
  pages: number;
  /** Components with issues on this page, most issues first. */
  components?: { name: string; count: number }[];
  /** The component filter in force, or null for every component. */
  component?: string | null;
  /** The latest route changes, newest first, one line each. */
  routeChanges?: string[];
}

export interface PillMenu {
  /** The `⋯` button that opens the panel. */
  button: HTMLButtonElement;
  /** The panel itself (a sibling of the button). */
  panel: HTMLElement;
  setStatus(status: PillMenuStatus): void;
  /** Open the panel up or down, and align it left or right, to suit the pill's corner. */
  setPlacement(opensUp: boolean, alignLeft: boolean): void;
  destroy(): void;
}

const SEVERITY_LABEL: Record<MinImpact, string> = {
  minor: 'All issues',
  moderate: 'Moderate and above',
  serious: 'Serious and above',
  critical: 'Critical only',
};

const CORNER_LABEL: Record<PillPosition, string> = {
  'bottom-left': 'Bottom left',
  'bottom-right': 'Bottom right',
  'top-left': 'Top left',
  'top-right': 'Top right',
};

const LAYER_LABEL: Record<'highlights' | 'tabOrder' | 'focusPreview', [string, string]> = {
  highlights: ['Highlights', 'Boxes over each issue'],
  tabOrder: ['Tab order', 'Numbered path through the page'],
  focusPreview: ['Focus preview', 'Role, name and state of the focused control'],
};

let nextId = 0;

/**
 * The settings menu behind the pill's `⋯` button: a disclosure (APG pattern), not
 * an ARIA menu, because it holds form controls. Native checkboxes and a select,
 * so keyboard and screen-reader support come from the browser. Escape or a click
 * outside closes it; Escape returns focus to the button.
 */
export function createPillMenu(doc: Document, options: PillMenuOptions): PillMenu {
  const id = `ngbr-a11y-menu-${nextId++}`;
  let settings = { ...options.settings };

  const button = doc.createElement('button');
  button.type = 'button';
  button.textContent = '⋯';
  button.setAttribute('aria-label', 'a11y devtools settings');
  button.setAttribute('aria-expanded', 'false');
  button.setAttribute('aria-controls', id);
  Object.assign(button.style, {
    minWidth: '28px',
    minHeight: '28px',
    padding: '0 8px',
    border: '1px solid rgba(255,255,255,0.18)',
    borderRadius: '999px',
    background: 'rgba(20,22,28,0.94)',
    color: '#f4f4f5',
    font: '700 14px/1 ui-sans-serif, system-ui, sans-serif',
    cursor: 'pointer',
    pointerEvents: 'auto',
  });

  const panel = doc.createElement('div');
  panel.id = id;
  panel.hidden = true;
  Object.assign(panel.style, {
    position: 'absolute',
    width: '260px',
    padding: '10px 12px',
    borderRadius: '8px',
    border: '1px solid rgba(255,255,255,0.18)',
    background: 'rgba(20,22,28,0.97)',
    color: '#f4f4f5',
    font: '13px/1.45 ui-sans-serif, system-ui, sans-serif',
    boxShadow: '0 4px 18px rgba(0,0,0,0.45)',
    pointerEvents: 'auto',
    textAlign: 'left',
  });

  const placePanel = (opensUp: boolean, alignLeft: boolean): void => {
    Object.assign(panel.style, {
      top: opensUp ? '' : 'calc(100% + 8px)',
      bottom: opensUp ? 'calc(100% + 8px)' : '',
      left: alignLeft ? '0' : '',
      right: alignLeft ? '' : '0',
    });
  };
  placePanel(!!options.opensUp, !!options.alignLeft);

  const muted = '#b9c0cc'; // 9.9:1 on the panel background

  const status = doc.createElement('p');
  Object.assign(status.style, { margin: '0 0 8px', color: muted });

  const fieldset = doc.createElement('fieldset');
  Object.assign(fieldset.style, { margin: '0 0 10px', padding: '0', border: '0' });
  const legend = doc.createElement('legend');
  legend.textContent = 'Show on the page';
  Object.assign(legend.style, { padding: '0', marginBottom: '4px', fontWeight: '700' });
  fieldset.append(legend);

  for (const key of Object.keys(LAYER_LABEL) as (keyof typeof LAYER_LABEL)[]) {
    const [text, hint] = LAYER_LABEL[key];
    const label = doc.createElement('label');
    Object.assign(label.style, { display: 'flex', gap: '8px', alignItems: 'flex-start', padding: '3px 0', cursor: 'pointer' });
    const box = doc.createElement('input');
    box.type = 'checkbox';
    // Name is just the setting ("Tab order"); the hint is its description.
    box.setAttribute('aria-labelledby', `${id}-${key}`);
    box.setAttribute('aria-describedby', `${id}-${key}-hint`);
    box.checked = settings[key];
    Object.assign(box.style, { width: '16px', height: '16px', margin: '2px 0 0', accentColor: '#3ecf8e' });
    box.addEventListener('change', () => update({ [key]: box.checked }));
    const words = doc.createElement('span');
    const name = doc.createElement('span');
    name.id = `${id}-${key}`;
    name.textContent = text;
    const sub = doc.createElement('span');
    sub.id = `${id}-${key}-hint`;
    sub.textContent = hint;
    Object.assign(sub.style, { display: 'block', fontSize: '12px', color: muted });
    words.append(name, sub);
    label.append(box, words);
    fieldset.append(label);
  }

  const severityLabel = doc.createElement('label');
  severityLabel.textContent = 'Show issues';
  Object.assign(severityLabel.style, { display: 'block', fontWeight: '700', marginBottom: '4px' });
  const select = doc.createElement('select');
  select.id = `${id}-severity`;
  severityLabel.htmlFor = select.id;
  for (const impact of IMPACTS) {
    const opt = doc.createElement('option');
    opt.value = impact;
    opt.textContent = SEVERITY_LABEL[impact];
    select.append(opt);
  }
  select.value = settings.minImpact;
  const selectStyle = {
    width: '100%',
    minHeight: '28px',
    marginBottom: '10px',
    font: 'inherit',
    color: '#f4f4f5',
    background: '#2a2e37',
    border: '1px solid rgba(255,255,255,0.3)',
    borderRadius: '4px',
  };
  Object.assign(select.style, selectStyle);
  select.addEventListener('change', () => update({ minImpact: select.value as MinImpact }));

  // Per-component filter. Its options follow the components on the current page.
  const componentLabel = doc.createElement('label');
  componentLabel.textContent = 'Show component';
  Object.assign(componentLabel.style, { display: 'block', fontWeight: '700', marginBottom: '4px' });
  const componentSelect = doc.createElement('select');
  componentSelect.id = `${id}-component`;
  componentLabel.htmlFor = componentSelect.id;
  Object.assign(componentSelect.style, selectStyle);
  componentSelect.addEventListener('change', () => options.onComponentChange?.(componentSelect.value || null));
  let componentOptionsKey = '';

  /** Rebuild the options only when they change, so an open select isn't reset under the user. */
  function setComponentOptions(components: { name: string; count: number }[], selected: string | null): void {
    const list = [...components];
    // Keep a chosen component listed after its issues are fixed, so the filter stays visible.
    if (selected && !list.some((c) => c.name === selected)) list.push({ name: selected, count: 0 });
    const key = JSON.stringify([list, selected]);
    if (key === componentOptionsKey) return;
    componentOptionsKey = key;
    const all = doc.createElement('option');
    all.value = '';
    all.textContent = 'All components';
    const opts = list.map(({ name, count }) => {
      const opt = doc.createElement('option');
      opt.value = name;
      opt.textContent = `${name} (${count})`;
      return opt;
    });
    componentSelect.replaceChildren(all, ...opts);
    componentSelect.value = selected ?? '';
  }
  setComponentOptions([], null);

  const download = doc.createElement('button');
  download.type = 'button';
  download.textContent = 'Download report';
  Object.assign(download.style, {
    width: '100%',
    minHeight: '28px',
    font: '600 13px/1 ui-sans-serif, system-ui, sans-serif',
    color: '#0d1f17',
    background: '#3ecf8e',
    border: '0',
    borderRadius: '4px',
    cursor: 'pointer',
  });
  download.addEventListener('click', () => options.onDownload());
  const pagesNote = doc.createElement('p');
  Object.assign(pagesNote.style, { margin: '4px 0 0', fontSize: '12px', color: muted });

  // The latest route changes: where focus went, the title, what was announced.
  const routesHeading = doc.createElement('p');
  routesHeading.id = `${id}-routes`;
  routesHeading.textContent = 'Route changes';
  Object.assign(routesHeading.style, { margin: '10px 0 4px', fontWeight: '700' });
  const routesList = doc.createElement('ul');
  routesList.setAttribute('aria-labelledby', routesHeading.id);
  Object.assign(routesList.style, { margin: '0', padding: '0 0 0 16px', fontSize: '12px', color: muted });
  const routes = doc.createElement('div');
  routes.hidden = true;
  routes.append(routesHeading, routesList);

  // Where the pill sits, so it can be moved off an app control it covers.
  const cornerLabel = doc.createElement('label');
  cornerLabel.textContent = 'Corner';
  Object.assign(cornerLabel.style, { display: 'block', fontWeight: '700', marginBottom: '4px' });
  const cornerSelect = doc.createElement('select');
  cornerSelect.id = `${id}-corner`;
  cornerLabel.htmlFor = cornerSelect.id;
  for (const corner of CORNERS) {
    const opt = doc.createElement('option');
    opt.value = corner;
    opt.textContent = CORNER_LABEL[corner];
    cornerSelect.append(opt);
  }
  cornerSelect.value = settings.corner ?? 'bottom-left';
  Object.assign(cornerSelect.style, selectStyle);
  cornerSelect.addEventListener('change', () => update({ corner: cornerSelect.value as PillPosition }));

  const componentControls = options.onComponentChange ? [componentLabel, componentSelect] : [];
  panel.append(
    status,
    fieldset,
    severityLabel,
    select,
    ...componentControls,
    cornerLabel,
    cornerSelect,
    download,
    pagesNote,
    routes,
  );

  function update(patch: Partial<DevtoolsSettings>): void {
    settings = { ...settings, ...patch };
    options.onChange(settings);
  }

  let isOpen = false;
  const setOpen = (open: boolean): void => {
    isOpen = open;
    panel.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
  };
  button.addEventListener('click', () => setOpen(!isOpen));

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || !isOpen) return;
    event.stopPropagation(); // don't also close an app dialog underneath
    setOpen(false);
    button.focus();
  };
  panel.addEventListener('keydown', onKeyDown);
  button.addEventListener('keydown', onKeyDown);

  const onPointerDown = (event: Event): void => {
    const target = event.target as Node | null;
    if (isOpen && target && !panel.contains(target) && !button.contains(target)) setOpen(false);
  };
  doc.addEventListener('pointerdown', onPointerDown, true);

  // Inline styles can't do :focus-visible; draw the rings from focus events.
  for (const el of [button, download, select, componentSelect, cornerSelect]) {
    el.addEventListener('focus', () => {
      if (el.matches(':focus-visible')) {
        el.style.outline = '2px solid #7ab8ff';
        el.style.outlineOffset = '2px';
      }
    });
    el.addEventListener('blur', () => {
      el.style.outline = '';
    });
  }

  return {
    button,
    panel,
    setStatus({ found, shown, pages, components, component, routeChanges }) {
      if (components) setComponentOptions(components, component ?? null);
      if (routeChanges) {
        routes.hidden = routeChanges.length === 0;
        routesList.replaceChildren(
          ...routeChanges.map((line) => {
            const item = doc.createElement('li');
            item.textContent = line;
            return item;
          }),
        );
      }
      const issues = `${found} ${found === 1 ? 'issue' : 'issues'} on this page`;
      status.textContent = shown === found ? issues : `${issues}, ${shown} shown`;
      pagesNote.textContent = `Covers ${pages} ${pages === 1 ? 'page' : 'pages'} visited since the app loaded.`;
      download.disabled = pages === 0;
      download.style.opacity = pages === 0 ? '0.6' : '1';
    },
    setPlacement: placePanel,
    destroy() {
      doc.removeEventListener('pointerdown', onPointerDown, true);
    },
  };
}
