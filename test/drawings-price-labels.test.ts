// @vitest-environment jsdom
// A drawing can keep its prices on the price scale: a horizontal line or ray does from the start,
// any other drawing once its Price labels setting is on. The chips read like the scale's own, and
// they make room for the chips the scale already shows and for each other.
import { describe, it, expect, beforeAll, afterEach } from 'vitest';

(globalThis as { CSS?: unknown }).CSS ??= { escape: (v: string) => v };
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
};

import { createDrawing, deserializeDrawing, type Drawing, type DrawingTypeKey, type Projector } from '../src/core/drawings';
import { DrawingPainter, type AxisScale } from '../src/renderers/native/drawings/DrawingPainter';
import { placeAxisTags } from '../src/renderers/native/chrome/axisTags';
import { DrawingSettingsPopup, type SettingsActions } from '../src/renderers/native/drawings/DrawingSettingsPopup';
import { DARK_THEME } from '../src/core/theme';
import type { VelaTheme } from '../src/core/options';

beforeAll(() => {
    Element.prototype.animate ??= (() => ({ cancel() {}, finish() {}, addEventListener() {} })) as unknown as Element['animate'];
});

afterEach(() => {
    document.body.replaceChildren();
});

const T0 = Date.UTC(2026, 0, 5, 10);
const T1 = Date.UTC(2026, 0, 5, 14);

/** One 400×200 pane, 'price': x = minutes since T0, y = 200 − price. */
function projector(): Projector {
    return {
        xOf: (t) => (t - T0) / 60_000,
        yOf: (price, paneId) => (paneId === 'price' ? 200 - price : null),
        pxToPoint: (x, y) => ({ time: T0 + x * 60_000, price: 200 - y }),
        paneIdAtY: () => 'price',
        paneRect: (paneId) => (paneId === 'price' ? { top: 0, height: 200 } : null),
        width: 400,
        height: 200,
    };
}

function make(type: DrawingTypeKey, prices: number[], style: Record<string, unknown> = {}): Drawing {
    const anchors = prices.map((price, i) => ({ time: i === 0 ? T0 : T1, price }));
    const d = createDrawing(type, { id: `${type}-${prices.join('-')}`, paneId: 'price', anchors })!;
    Object.assign(d.style, style);
    return d;
}

interface Chip { text: string; top: number; x: number; fill: string }

/** Paint the drawings' axis chips; the price-scale chips (x past the plot), top to bottom. */
function scaleChips(drawings: Drawing[], scale: AxisScale = {}): Chip[] {
    const rects: Array<{ x: number; y: number; fill: string }> = [];
    const texts: Array<{ text: string; x: number; y: number }> = [];
    const noop = () => {};
    const ctx = {
        fillStyle: '',
        font: '',
        textBaseline: '',
        textAlign: '',
        save: noop,
        restore: noop,
        setLineDash: noop,
        measureText: (t: string) => ({ width: t.length * 6 }),
        fillRect(x: number, y: number) {
            rects.push({ x, y, fill: String(this.fillStyle) });
        },
        fillText(text: string, x: number, y: number) {
            texts.push({ text, x, y });
        },
    };
    const theme = { ...DARK_THEME, fontFamily: 'sans-serif' } as VelaTheme;
    new DrawingPainter().paintAxisTags(ctx as unknown as CanvasRenderingContext2D, drawings, projector(), theme, () => '', {}, scale);
    return rects
        .map((r, i) => ({ text: texts[i]!.text, top: r.y, x: r.x, fill: r.fill }))
        .filter((c) => c.x > 400)
        .sort((a, b) => a.top - b.top);
}

describe('drawing prices on the price scale', () => {
    it('a new horizontal line or ray shows its price on the scale, centered on the line', () => {
        for (const type of ['hline', 'hray'] as const) {
            const chips = scaleChips([make(type, [120])]);
            expect(chips.map((c) => c.text), type).toEqual(['120']);
            expect(chips[0]!.top + 8, type).toBe(80); // the line sits at y = 200 − 120
        }
    });

    it('a new trend line, box or other drawing adds nothing to the scale until its Price labels is on', () => {
        expect(scaleChips([make('trendline', [120, 90]), make('box', [130, 110])])).toEqual([]);
        expect(scaleChips([make('trendline', [120, 105], { priceLabels: true })]).map((c) => c.text)).toEqual(['120', '105']);
        expect(scaleChips([make('box', [130, 110], { priceLabels: true })]).map((c) => c.text)).toEqual(['130', '110']);
    });

    it('a drawing whose points sit at one price shows that price once', () => {
        expect(scaleChips([make('trendline', [100, 100], { priceLabels: true })]).map((c) => c.text)).toEqual(['100']);
    });

    it('a horizontal line with Price labels turned off shows no price on the scale', () => {
        expect(scaleChips([make('hline', [120], { priceLabels: false })])).toEqual([]);
    });

    it('a hidden drawing and a price above or below the visible range show no chip', () => {
        const hidden = make('hline', [120]);
        hidden.visible = false;
        expect(scaleChips([hidden, make('hline', [250]), make('hline', [-10])])).toEqual([]);
    });

    it('the chip wears the line color, or the fill when the border is not drawn', () => {
        expect(scaleChips([make('hline', [120], { lineColor: '#ff9800' })])[0]!.fill).toBe('rgba(255, 152, 0, 1)');
        const box = make('box', [130, 110], { priceLabels: true, lineColor: 'transparent', fillColor: 'rgba(41, 98, 255, 0.2)' });
        expect(scaleChips([box])[0]!.fill).toBe('rgba(41, 98, 255, 1)'); // solid, like the scale's own chips
    });

    it('a chip reads the price as the scale writes it', () => {
        const chips = scaleChips([make('hline', [120])], { text: (price) => `+${(price - 100).toFixed(2)}%` });
        expect(chips.map((c) => c.text)).toEqual(['+20.00%']);
    });

    it('a pane whose scale shows no values gets no drawing chips', () => {
        expect(scaleChips([make('hline', [120])], { text: () => '' })).toEqual([]);
    });

    it('chips step around the last-price chip, which keeps its place', () => {
        // The last-price chip covers y 72–88; a line at 120 (y = 80) would sit right on it.
        const chips = scaleChips([make('hline', [120])], { taken: () => [{ top: 72, height: 16 }] });
        expect(chips).toHaveLength(1);
        const top = chips[0]!.top;
        expect(top + 16 <= 72 || top >= 88).toBe(true);
    });

    it('two lines at nearly the same price both stay readable, in price order', () => {
        const chips = scaleChips([make('hline', [101]), make('hline', [100])]);
        expect(chips.map((c) => c.text)).toEqual(['101', '100']);
        expect(chips[1]!.top - chips[0]!.top).toBeGreaterThanOrEqual(16);
    });

    it('a vertical line and a note have no prices to show', () => {
        expect(make('vline', [100]).priceLabelPrices()).toEqual([]);
        const note = createDrawing('note', { id: 'n', paneId: 'price', anchors: [{ time: T0, price: 100 }] })!;
        expect(note.priceLabelPrices()).toEqual([]);
    });

    it('the Price labels choice is saved with the drawing', () => {
        const line = make('hline', [120], { priceLabels: false });
        const trend = make('trendline', [120, 90], { priceLabels: true });
        expect(deserializeDrawing(JSON.parse(JSON.stringify(line.serialize())))!.showsPriceLabels()).toBe(false);
        expect(deserializeDrawing(JSON.parse(JSON.stringify(trend.serialize())))!.showsPriceLabels()).toBe(true);
    });

    it('a horizontal line saved before this option existed shows its price', () => {
        const doc = make('hline', [120]).serialize();
        delete (doc.style as { priceLabels?: boolean }).priceLabels;
        expect(deserializeDrawing(doc)!.showsPriceLabels()).toBe(true);
    });
});

describe('placing chips on a crowded price scale', () => {
    const chip = (top: number) => ({ top, height: 16 });

    it('a chip with room stays on its own price', () => {
        expect(placeAxisTags([chip(50)], [chip(100)], 0, 200)).toEqual([50]);
    });

    it('a chip on top of a fixed chip moves to the nearer side of it', () => {
        expect(placeAxisTags([chip(95)], [chip(100)], 0, 200)).toEqual([84]); // just above
        expect(placeAxisTags([chip(105)], [chip(100)], 0, 200)).toEqual([116]); // just below
    });

    it('chips keep their price order when they push each other', () => {
        expect(placeAxisTags([chip(52), chip(50)], [], 0, 200)).toEqual([66, 50]);
    });

    it('keeps both prices in order when they are crowded against the bottom edge', () => {
        const [upper, lower] = placeAxisTags([chip(180), chip(182)], [], 0, 200);
        expect(upper).not.toBeNull();
        expect(lower).not.toBeNull();
        expect(upper! + 16).toBeLessThanOrEqual(lower!);
        expect(lower! + 16).toBeLessThanOrEqual(200);
    });

    it('a chip with no room left in the pane is left off', () => {
        expect(placeAxisTags([chip(2)], [chip(0), chip(16)], 0, 32)).toEqual([null]);
    });
});

describe('the Price labels setting', () => {
    const settled = () => new Promise<void>((r) => setTimeout(r, 50));

    async function openSettings(drawing: Drawing) {
        let live = drawing;
        const actions = {
            resolve: () => live,
            patch: (p: Record<string, unknown>) => {
                live.applySettings(p);
                live = deserializeDrawing(live.serialize())!;
            },
            restore: (doc: ReturnType<Drawing['serialize']>) => {
                live = deserializeDrawing(doc)!;
            },
            setLocked: () => {},
            reorder: () => {},
            duplicate: () => {},
            resetSettings: () => {},
            remove: () => {},
            templates: () => [],
            saveTemplate: () => {},
            removeTemplate: () => {},
            applyToolSettings: () => {},
            preview: () => {},
        } as unknown as SettingsActions;
        const host = document.createElement('div');
        document.body.append(host);
        const popup = new DrawingSettingsPopup(host, DARK_THEME, { chartBarMs: () => 5 * 60_000, timeZone: () => 'UTC' });
        popup.open([drawing], null, actions);
        host.querySelector<HTMLButtonElement>('.vela-dpop [data-tip="Settings"]')!.click();
        await settled();
        const row = (): HTMLElement | undefined => [...host.querySelectorAll<HTMLElement>('.vela-dsp-row')].find((r) => r.querySelector('.vela-dsp-lab')?.textContent === 'Price labels');
        const box = (): HTMLInputElement => row()!.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
        return { popup, row, box, live: () => live };
    }

    it("is on for a horizontal line and off for a trend line, and switching it changes the drawing's own setting", async () => {
        const line = await openSettings(make('hline', [120]));
        expect(line.box().checked).toBe(true);
        line.box().click();
        expect(line.live().showsPriceLabels()).toBe(false);
        line.popup.destroy();

        const trend = await openSettings(make('trendline', [120, 90]));
        expect(trend.box().checked).toBe(false);
        trend.box().click();
        expect(trend.live().style.priceLabels).toBe(true);
        trend.popup.destroy();
    });

    it('is not offered on a drawing with no price of its own', async () => {
        const s = await openSettings(make('vline', [100]));
        expect(s.row()).toBeUndefined();
        s.popup.destroy();
    });
});
