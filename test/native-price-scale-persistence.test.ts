import { describe, expect, it, vi } from 'vitest';
import { NativeRenderer } from '../src/renderers/native/NativeRenderer';
import { scaleWrites } from '../src/widget/context-menu-model';

// Exercise the actual framing and scale passes without mounting a canvas.
/* eslint-disable @typescript-eslint/no-explicit-any -- the computed pane bounds are renderer internals */
function chart() {
    const r = new NativeRenderer();
    const view = r as any;
    view.coords.setSize(800, 400, 1);
    view.scheduler = { invalidate() {} };
    view.animator = { active: false, stop() {} };
    view.introPlayed = true;
    const price = view.scene.ensurePane('price', 'price', 0);
    const load = (close: number, preserveView = false) => {
        const bars = Array.from({ length: 50 }, (_, i) => ({
            time: 1700000000000 + i * 60000, open: close, high: close + 1, low: close - 1, close, volume: 1,
        }));
        r.setBars(bars, { preserveView });
        view.computeScales();
    };
    return { r, view, price, load };
}

describe('price scale preferences', () => {
    it('fits each replacement series once with Auto off, then holds that range during backfill', () => {
        const { r, price, load } = chart();
        load(100);
        r.applyFeature('autoScale', false);
        load(500);
        expect(r.readFeature('autoScale')).toBe(false);
        expect(price.scale.min).toBeGreaterThan(490);
        expect(price.scale.max).toBeGreaterThan(500);
        const frozen = { ...price.scale };
        load(510, true);
        expect(price.scale).toEqual(frozen);
        load(100);
        expect(price.scale.max).toBeLessThan(110);
        expect(r.readFeature('autoScale')).toBe(false);
        r.applyFeature('autoScale', true);
        load(200, true);
        expect(price.scale.min).toBeGreaterThan(190);
    });

    it('restores manual mode before the first bars without freezing a placeholder or another market’s prices', () => {
        const original = chart();
        original.load(100);
        original.r.applyFeature('autoScale', false);
        const { r, price, load, view } = chart();
        r.applyConfig(JSON.parse(JSON.stringify(original.r.getConfig())));
        expect(r.readFeature('autoScale')).toBe(false);
        r.applyConfig({ priceScale: { auto: 'invalid', invert: true } });
        load(300);
        expect(price.manualScale?.min).toBeGreaterThan(290);
        r.applyFeature('logScale', true);
        expect(price.manualScale.log).toBe(true);
        view.resetView();
        expect(r.readFeature('autoScale')).toBe(true);
        expect(price.manualScale).toBeNull();
    });

    it.each([
        ['autoScale', false], ['scalePriceOnly', true], ['invertScale', true], ['freePan', true],
        ['axisLabels', false], ['priceLabel', false], ['countdown', false],
        ['indicatorValueLabels', false], ['indicatorNameLabels', true], ['currentPriceLine', false],
    ] as const)('reports and restores an isolated %s change', (key, value) => {
        const { r } = chart();
        const save = vi.fn(() => r.getConfig());
        r.onConfigChanged(save);
        r.applyFeature(key, value);
        expect(save).toHaveBeenCalledOnce();
        const restored = new NativeRenderer();
        restored.applyConfig(save.mock.results[0]!.value);
        expect(restored.readFeature(key)).toBe(value);
    });

    it('saves the last-price animation switch only when its on/off state changes', () => {
        const r = new NativeRenderer();
        const save = vi.fn(() => r.getConfig().priceScale.animateLastPrice);
        r.onConfigChanged(save);
        r.applyFeature('animLiveBar', 100);
        r.applyFeature('animLiveBar', 200);
        r.applyFeature('animLiveBar', false);
        expect(save.mock.results.map((result) => result.value)).toEqual([true, false]);
    });

    it('keeps study axis buttons independent of the saved price scale', () => {
        const { r, view, load } = chart();
        load(100);
        const study = view.scene.ensurePane('study', 'study', 1);
        const save = vi.fn();
        r.onConfigChanged(save);
        view.togglePaneAuto('study');
        r.applyFeature('logScale', { pane: 'study', value: true });
        expect(study.manualScale.log).toBe(true);
        expect(r.readFeature('autoScale')).toBe(true);
        expect(save).not.toHaveBeenCalled();
        view.togglePaneAuto('price');
        expect(r.readFeature('autoScale')).toBe(false);
        expect(save).toHaveBeenCalledOnce();
    });

    it('reports each scale mode, including the return to Regular', () => {
        const { r } = chart();
        const restored = new NativeRenderer();
        r.onConfigChanged(() => restored.applyConfig(r.getConfig()));
        for (const choice of ['percent', 'indexed', 'log', 'regular'] as const) {
            for (const [key, value] of scaleWrites(choice, null)) r.applyFeature(key, value);
            expect(restored.readFeature('scaleMode')).toBe(choice === 'indexed' || choice === 'percent' ? choice : 'price');
            expect(restored.readFeature('logScale')).toBe(choice === 'log');
        }
    });
});
