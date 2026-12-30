// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createDrawing, deserializeDrawing, type Drawing, type DrawingTypeKey } from '../src/core/drawings';
import { DARK_THEME } from '../src/core/theme';
import { DrawingSettingsPopup } from '../src/renderers/native/drawings/DrawingSettingsPopup';

beforeAll(() => {
    (globalThis as { CSS?: unknown }).CSS ??= { escape: (v: string) => v };
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
        observe() {}
        unobserve() {}
        disconnect() {}
    };
    Element.prototype.animate ??= (() => ({ cancel() {}, finish() {}, addEventListener() {} })) as unknown as Element['animate'];
});

afterEach(() => {
    document.body.replaceChildren();
});

function make(type: DrawingTypeKey): Drawing {
    const anchors = [{ time: 0, price: 10 }, { time: 10, price: 20 }, { time: 5, price: 30 }];
    return createDrawing(type, { paneId: 'price', anchors: type === 'curve' ? anchors : anchors.slice(0, 2) })!;
}

function open(...drawings: Drawing[]) {
    const host = document.createElement('div');
    document.body.append(host);
    const popup = new DrawingSettingsPopup(host, DARK_THEME);
    const sync = () => {
        drawings = drawings.map((d) => deserializeDrawing(d.serialize())!);
        popup.syncPanel();
    };
    popup.open(drawings, null, {
        resolve: () => drawings[0]!,
        patch: (p) => {
            for (const d of drawings) d.applySettings(p);
            sync();
        },
        restore: (doc) => {
            drawings = [deserializeDrawing(doc)!];
            sync();
        },
        setLocked() {},
        reorder() {},
        duplicate() {},
        resetSettings() {},
        remove() {},
    });
    const trigger = (label: string) => host.querySelector<HTMLButtonElement>(`.vela-dpop [data-tip="${label}"]`);
    const choices = () => [...host.querySelectorAll<HTMLButtonElement>('.vela-dpop-item')];
    const segment = (group: string, label: string) =>
        host.querySelector<HTMLButtonElement>(`.vela-dsp-seg[aria-label="${group}"] button[aria-label="${label}"]`)!;
    return { popup, host, trigger, choices, segment, live: () => drawings };
}

describe('line marker controls', () => {
    it('shows legacy arrows and keeps the two ends independent across panel and toolbar edits', () => {
        const line = make('trendline');
        line.style.arrowRight = true;
        const s = open(line);
        s.popup.openPanel();
        expect(s.segment('Start marker', 'None').getAttribute('aria-pressed')).toBe('true');
        expect(s.segment('End marker', 'Arrow').getAttribute('aria-pressed')).toBe('true');
        s.segment('End marker', 'Circle').click();
        s.segment('Start marker', 'Arrow').click();
        expect(s.live()[0]!.style).toMatchObject({ startMarker: 'arrow', endMarker: 'circle' });
        s.trigger('End marker')!.click();
        expect(s.choices().map((b) => b.textContent)).toEqual(['None', 'Circle', 'Arrow']);
        expect(s.choices().find((b) => b.dataset.active === '1')?.textContent).toBe('Circle');
        s.choices()[0]!.click();
        expect(s.segment('End marker', 'None').getAttribute('aria-pressed')).toBe('true');
        expect(s.live()[0]!.style).toMatchObject({ startMarker: 'arrow', endMarker: 'none' });
        s.popup.destroy();
    });

    it('shows differing effective ends as mixed and applies a single choice to every selected tool', () => {
        const s = open(make('path'), make('curve'), make('polyline'));
        expect(s.trigger('Start marker')!.textContent).toBe('');
        const end = s.trigger('End marker')!;
        expect(end.textContent).toBe('—');
        end.click();
        expect(s.choices().some((b) => b.dataset.active === '1')).toBe(false);
        s.choices().find((b) => b.textContent === 'Circle')!.click();
        expect(s.live().map((d) => d.style.endMarker)).toEqual(['circle', 'circle', 'circle']);
        expect(end.textContent).toBe('');
        s.popup.destroy();
    });

    it('only offers the fixed end of a ray and restores its marker when the panel is cancelled', () => {
        const s = open(make('ray'));
        const start = s.trigger('Start marker')!;
        expect(s.trigger('End marker')).toBeNull();
        s.popup.openPanel();
        expect(s.host.querySelector('.vela-dsp-seg[aria-label="End marker"]')).toBeNull();
        s.segment('Start marker', 'Circle').click();
        expect(start.querySelector('circle')).not.toBeNull();
        const footer = s.host.querySelectorAll<HTMLButtonElement>('.vela-dsp .vela-dialog-footer button');
        [...footer].find((b) => b.textContent === 'Cancel')!.click();
        expect(start.querySelector('circle')).toBeNull();
        s.popup.destroy();
    });

    it('hides markers when any selected tool lacks them', () => {
        const s = open(make('trendline'), make('box'));
        expect(s.trigger('Start marker')).toBeNull();
        expect(s.trigger('End marker')).toBeNull();
        s.popup.destroy();
    });
});
