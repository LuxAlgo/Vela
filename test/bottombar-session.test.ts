// @vitest-environment jsdom
// The bottom bar's session dropdown (src/widget/bottombar.ts): shown only on a market
// that has sessions, its trigger reads the picked session's short name and its menu lists
// the sessions the active symbol has — the all-hours row only for a symbol that declares
// an all-hours tape. The kit menu is replaced by a recorder (its rows, its selection);
// the real menu opening over the bar is proven in the browser.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { MenuItemDescriptor } from '@luxalgo/vela-ui/dropdown-menu';

// This jsdom build ships no `CSS` global; the style injector only needs `escape`.
(globalThis as { CSS?: unknown }).CSS ??= { escape: (v: string) => v };

const menus = vi.hoisted(() => [] as Array<{ triggerId: string | undefined; items: readonly MenuItemDescriptor[]; select: (id: string) => void; destroyed: boolean }>);

vi.mock('@luxalgo/vela-ui/dropdown-menu', () => ({
    DropdownMenu: class {
        private readonly rec: (typeof menus)[number];
        constructor(opts: { triggerId?: string; items: readonly MenuItemDescriptor[]; onSelect?: (id: string) => void }) {
            this.rec = { triggerId: opts.triggerId, items: opts.items, select: (id) => opts.onSelect?.(id), destroyed: false };
            menus.push(this.rec);
        }
        setItems(items: readonly MenuItemDescriptor[]): void {
            this.rec.items = items;
        }
        destroy(): void {
            this.rec.destroyed = true;
        }
    },
}));

import { Bottombar } from '../src/widget/bottombar';

beforeEach(() => {
    menus.length = 0;
});

function mount(onSession = vi.fn()) {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const bar = new Bottombar(host, { timezone: 'Etc/UTC', onRange: () => {}, onTimezone: () => {}, onSession });
    const trigger = bar.el.querySelector<HTMLButtonElement>('button.vela-bb-session')!;
    const menu = menus.find((m) => m.triggerId === 'vela-bb-session')!;
    const rows = () => menu.items.map((i) => [i.id, i.label, i.hint, i.checked === true]);
    return { bar, trigger, menu, rows, onSession };
}

describe('Bottombar — the session dropdown', () => {
    it('is one dropdown, not a row of chips: a trigger with its own menu, hidden until a market has sessions', () => {
        const { bar, trigger, menu } = mount();
        expect(trigger).not.toBeNull();
        expect(menu).toBeDefined();
        expect(bar.el.querySelectorAll('.vela-bb-session-btn')).toHaveLength(0);
        expect(trigger.style.display).toBe('none');
        // A separator stands between the time zone and the dropdown, and only with the dropdown.
        const sep = bar.el.querySelector<HTMLElement>('.vela-bb-sep')!;
        expect(sep.previousElementSibling?.classList.contains('vela-bb-tz')).toBe(true);
        expect(sep.nextElementSibling).toBe(trigger);
        expect(sep.style.display).toBe('none');
        bar.setSession({ session: 'regular', enabled: true });
        expect(trigger.style.display).toBe('');
        expect(sep.style.display).toBe('');
        bar.setSession({ session: 'regular', enabled: false });
        expect(trigger.style.display).toBe('none');
        expect(sep.style.display).toBe('none');
        bar.destroy();
        expect(menu.destroyed).toBe(true);
    });

    it('lists the regular and the extended sessions, the picked one checked, the trigger reading its short name', () => {
        const { bar, trigger, rows } = mount();
        bar.setSession({ session: 'regular', enabled: true });
        expect(rows()).toEqual([
            ['regular', 'Regular trading hours', 'RTH', true],
            ['extended', 'Extended trading hours', 'ETH', false],
        ]);
        expect(trigger.textContent).toBe('RTH');
        bar.setSession({ session: 'extended', enabled: true });
        expect(rows().map((r) => r[3])).toEqual([false, true]);
        expect(trigger.textContent).toBe('ETH');
        bar.destroy();
    });

    it('offers the all-hours row only when the symbol declares an all-hours tape', () => {
        const { bar, trigger, rows } = mount();
        bar.setSession({ session: 'regular', enabled: true });
        expect(rows().map((r) => r[0])).toEqual(['regular', 'extended']);
        const plainLabel = trigger.getAttribute('aria-label');

        bar.setSession({ session: 'regular', enabled: true, all: true });
        expect(rows()).toEqual([
            ['regular', 'Regular trading hours', 'RTH', true],
            ['extended', 'Extended trading hours', 'ETH', false],
            ['all', 'All hours', 'ALL', false],
        ]);
        expect(trigger.getAttribute('aria-label')).not.toBe(plainLabel); // the label names the third choice…

        bar.setSession({ session: 'regular', enabled: true });
        expect(rows().map((r) => r[0])).toEqual(['regular', 'extended']);
        expect(trigger.getAttribute('aria-label')).toBe(plainLabel); // …and reads as before without it
        bar.destroy();
    });

    it('never offers it on a market without sessions, even if asked to', () => {
        const { bar, trigger, rows } = mount();
        bar.setSession({ session: 'all', enabled: false, all: true });
        expect(trigger.style.display).toBe('none');
        expect(rows().map((r) => r[0])).toEqual(['regular', 'extended']);
        bar.destroy();
    });

    it("picking a row reports it and shows it picked at once; the all-hours row stays offered", () => {
        const { bar, trigger, menu, rows, onSession } = mount();
        bar.setSession({ session: 'extended', enabled: true, all: true });
        menu.select('all');
        expect(onSession).toHaveBeenCalledWith('all');
        expect(trigger.textContent).toBe('ALL');
        expect(rows().map((r) => [r[0], r[3]])).toEqual([['regular', false], ['extended', false], ['all', true]]);
        menu.select('regular');
        expect(onSession).toHaveBeenLastCalledWith('regular');
        expect(trigger.textContent).toBe('RTH');
        expect(rows().map((r) => r[0])).toEqual(['regular', 'extended', 'all']);
        bar.destroy();
    });

    it("an 'all' session on a symbol without the tape reads as the extended session", () => {
        const { bar, trigger, rows } = mount();
        bar.setSession({ session: 'all', enabled: true });
        expect(trigger.textContent).toBe('ETH');
        expect(rows().map((r) => [r[0], r[3]])).toEqual([['regular', false], ['extended', true]]);
        bar.setSession({ session: 'all', enabled: true, all: true });
        expect(trigger.textContent).toBe('ALL');
        bar.destroy();
    });
});
