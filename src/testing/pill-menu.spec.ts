import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTogglePill, type TogglePill } from '../toggle';
import type { DevtoolsSettings } from '../settings';

const settings: DevtoolsSettings = {
  highlights: true,
  tabOrder: false,
  focusPreview: true,
  minImpact: 'minor',
  corner: 'bottom-left',
};

describe('pill settings menu', () => {
  let pill: TogglePill | undefined;
  const menuButton = (): HTMLButtonElement => document.querySelector('button[aria-label="a11y devtools settings"]')!;
  const panel = (): HTMLElement => document.getElementById(menuButton().getAttribute('aria-controls')!)!;

  function open(over: { onChange?: (s: DevtoolsSettings) => void; onDownload?: () => void } = {}) {
    pill = createTogglePill({
      enabled: true,
      onToggle: () => {},
      menu: { settings, onChange: over.onChange ?? (() => {}), onDownload: over.onDownload ?? (() => {}) },
    });
  }

  afterEach(() => {
    pill?.destroy();
    pill = undefined;
  });

  it('keeps the open panel inside the pill region', () => {
    open();
    menuButton().click();
    expect(panel().closest('[role="region"]')).toBe(menuButton().closest('[role="region"]'));
    expect(panel().closest('[role="region"]')).not.toBeNull();
  });

  it('lists the latest route changes, and hides the list when there are none', () => {
    open();
    const routes = (): HTMLElement =>
      [...panel().querySelectorAll('p')].find((p) => p.textContent === 'Route changes')!.parentElement!;
    pill!.setStatus({ found: 0, shown: 0, pages: 1, routeChanges: [] });
    expect(routes().hidden).toBe(true);
    pill!.setStatus({ found: 1, shown: 1, pages: 2, routeChanges: ['/a → /b: focus on body, title unchanged, nothing announced'] });
    expect(routes().hidden).toBe(false);
    expect([...routes().querySelectorAll('li')].map((li) => li.textContent)).toEqual([
      '/a → /b: focus on body, title unchanged, nothing announced',
    ]);
  });

  it('is a disclosure: collapsed by default, expands on click', () => {
    open();
    expect(menuButton().getAttribute('aria-expanded')).toBe('false');
    expect(panel().hidden).toBe(true);
    menuButton().click();
    expect(menuButton().getAttribute('aria-expanded')).toBe('true');
    expect(panel().hidden).toBe(false);
  });

  it('reports layer and severity changes as whole settings', () => {
    const onChange = vi.fn();
    open({ onChange });
    const tabOrder = [...panel().querySelectorAll('label')].find((l) => l.textContent?.startsWith('Tab order'))!;
    const box = tabOrder.querySelector('input')!;
    expect(document.getElementById(box.getAttribute('aria-labelledby')!)?.textContent).toBe('Tab order');
    expect(document.getElementById(box.getAttribute('aria-describedby')!)?.textContent).toBe(
      'Numbered path through the page',
    );
    expect(box.checked).toBe(false);
    box.click();
    expect(onChange).toHaveBeenLastCalledWith({ ...settings, tabOrder: true });

    const select = panel().querySelector('select')!;
    expect(panel().querySelector(`label[for="${select.id}"]`)?.textContent).toBe('Show issues');
    select.value = 'serious';
    select.dispatchEvent(new Event('change'));
    expect(onChange).toHaveBeenLastCalledWith({ ...settings, tabOrder: true, minImpact: 'serious' });
  });

  it('reports a corner change, and setPosition moves the pill and flips the panel', () => {
    const onChange = vi.fn();
    open({ onChange });
    const region = menuButton().closest<HTMLElement>('[role="region"]')!;
    expect([region.style.bottom, region.style.left, region.style.top, region.style.right]).toEqual(['12px', '12px', '', '']);
    expect([panel().style.bottom, panel().style.left]).toEqual(['calc(100% + 8px)', '0px']);

    const corner = panel().querySelector<HTMLSelectElement>('select[id$="-corner"]')!;
    expect(panel().querySelector(`label[for="${corner.id}"]`)?.textContent).toBe('Corner');
    expect([...corner.options].map((o) => o.textContent)).toEqual(['Bottom left', 'Bottom right', 'Top left', 'Top right']);
    expect(corner.value).toBe('bottom-left');
    corner.value = 'top-right';
    corner.dispatchEvent(new Event('change'));
    expect(onChange).toHaveBeenLastCalledWith({ ...settings, corner: 'top-right' });

    pill!.setPosition('top-right');
    expect([region.style.top, region.style.right, region.style.bottom, region.style.left]).toEqual(['12px', '12px', '', '']);
    // At the top the panel opens below the pill, lined up with its right edge.
    expect([panel().style.top, panel().style.right, panel().style.bottom, panel().style.left]).toEqual([
      'calc(100% + 8px)',
      '0px',
      '',
      '',
    ]);
  });

  it('closes on Escape (focus back on the button) and on an outside click', () => {
    open();
    menuButton().click();
    const select = panel().querySelector('select')!;
    select.focus();
    select.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(panel().hidden).toBe(true);
    expect(document.activeElement).toBe(menuButton());

    menuButton().click();
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(panel().hidden).toBe(true);
  });

  it('shows counts and enables download once a page is recorded', () => {
    const onDownload = vi.fn();
    open({ onDownload });
    const download = [...panel().querySelectorAll('button')].find((b) => b.textContent === 'Download report')!;
    pill!.setStatus({ found: 0, shown: 0, pages: 0 });
    expect(download.disabled).toBe(true);

    pill!.setStatus({ found: 5, shown: 2, pages: 3 });
    expect(panel().textContent).toContain('5 issues on this page, 2 shown');
    expect(panel().textContent).toContain('Covers 3 pages');
    download.click();
    expect(onDownload).toHaveBeenCalled();
  });

  it('has no menu unless asked', () => {
    pill = createTogglePill({ enabled: true, onToggle: () => {} });
    expect(document.querySelector('button[aria-label="a11y devtools settings"]')).toBeNull();
    expect(() => pill!.setStatus({ found: 1, shown: 1, pages: 1 })).not.toThrow();
  });

  it('lists the page\'s components, keeps a chosen one after its issues go, and reports the choice', () => {
    const onComponentChange = vi.fn();
    pill = createTogglePill({
      enabled: true,
      onToggle: () => {},
      menu: { settings, onChange: () => {}, onDownload: () => {}, onComponentChange },
    });
    const select = (): HTMLSelectElement => panel().querySelector('select[id$="-component"]')!;
    const options = () => [...select().options].map((o) => o.textContent);
    pill.setStatus({ found: 3, shown: 3, pages: 1, components: [{ name: 'Header', count: 2 }, { name: 'Card', count: 1 }], component: null });
    expect(options()).toEqual(['All components', 'Header (2)', 'Card (1)']);

    select().value = 'Card';
    select().dispatchEvent(new Event('change'));
    expect(onComponentChange).toHaveBeenLastCalledWith('Card');

    const before = select().options[1];
    pill.setStatus({ found: 3, shown: 1, pages: 1, components: [{ name: 'Header', count: 2 }, { name: 'Card', count: 1 }], component: 'Card' });
    expect(select().options[1]).not.toBe(before); // rebuilt: the selection changed
    const same = select().options[1];
    pill.setStatus({ found: 3, shown: 1, pages: 1, components: [{ name: 'Header', count: 2 }, { name: 'Card', count: 1 }], component: 'Card' });
    expect(select().options[1]).toBe(same); // unchanged: not rebuilt under the user

    pill.setStatus({ found: 2, shown: 0, pages: 1, components: [{ name: 'Header', count: 2 }], component: 'Card' });
    expect(options()).toEqual(['All components', 'Header (2)', 'Card (0)']);
    expect(select().value).toBe('Card');

    select().value = '';
    select().dispatchEvent(new Event('change'));
    expect(onComponentChange).toHaveBeenLastCalledWith(null);
  });

  it('has no component filter when the app gives no handler', () => {
    open();
    expect(panel().querySelector('select[id$="-component"]')).toBeNull();
  });
});
