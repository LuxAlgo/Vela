// @vitest-environment jsdom
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Vela } from '../src/index';
import { installCanvasStandIn } from './support/canvas-stand-in';

(globalThis as { CSS?: unknown }).CSS ??= { escape: (v: string) => v };
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
};

const data = Array.from({ length: 60 }, (_, i) => ({
    time: 1_700_000_000_000 + i * 60_000,
    open: 100 + i,
    high: 102 + i,
    low: 99 + i,
    close: 101 + i,
    volume: 1,
}));
let restoreCanvas: () => void;
let chart: Vela;
beforeAll(() => {
    restoreCanvas = installCanvasStandIn();
});
afterAll(() => restoreCanvas());
beforeEach(async () => {
    const host = document.createElement('div');
    document.body.append(host);
    chart = new Vela(host, { data, live: false, volume: false });
    await chart.ready();
});
afterEach(() => {
    chart.destroy();
    document.body.replaceChildren();
});

async function addNative(type: string) {
    const handle = chart.addNativeIndicator(type);
    await new Promise<void>((resolve) => handle.on('ready', resolve));
    return handle;
}

describe('replacing a native indicator’s inputs', () => {
    it('rebuilds the declared inputs in place and leaves ordinary edits additive', async () => {
        const handle = await addNative('ppo');
        const { id } = handle;
        const defaults = handle.inputValues();
        const series = chart.inspect().totals.series;
        handle.moveTo('price');
        handle.setLegendValuesVisible(false);
        handle.setInputs({ fastLenght: 3, slowLength: 40 });
        handle.setInputs({ fastLength: 7 });
        expect(handle.inputValues()).toMatchObject({ fastLenght: 3, slowLength: 40, fastLength: 7 });

        const changed = vi.fn();
        chart.on('indicator:inputs', changed);
        handle.replaceInputs({ 'Show Histogram': false, fastLength: 9, 'Fast Length': 8, typo: 6 });
        expect(handle.inputValues()).toEqual({ ...defaults, showHistogram: false, fastLength: 9 });
        expect(changed).toHaveBeenCalledTimes(1);
        expect(changed).toHaveBeenCalledWith({ id });
        expect(chart.indicators()[0]).toBe(handle);
        expect(handle.id).toBe(id);
        expect(handle.legendValuesVisible).toBe(false);
        expect(chart.panes.list()).toMatchObject([{ id: 'price', indicators: [{ id, ownScale: true }] }]);
        expect(chart.inspect().totals.series).toBe(series - 1);

        handle.replaceInputs({});
        expect(handle.inputValues()).toEqual(defaults);
        expect(chart.inspect().totals.series).toBe(series);
    });

    it('ignores a shared title and accepts each of its keys independently', async () => {
        const handle = await addNative('rsi');
        const defaults = handle.inputValues();
        expect(handle.inputs.filter((i) => i.title === 'Overbought')).toHaveLength(2);
        handle.replaceInputs({ Overbought: 80, typo: 3 });
        expect(handle.inputValues()).toEqual(defaults);
        handle.replaceInputs({ overbought: 80, overboughtColor: '#123456', oversold: 0 });
        expect(handle.inputValues()).toEqual({ ...defaults, overbought: 80, overboughtColor: '#123456', oversold: 0 });
    });

    it('uses the replacement on resume after the native has already started', async () => {
        const handle = await addNative('ppo');
        const series = chart.inspect().totals.series;
        handle.setInput('typo', 42);
        handle.setVisible(false);
        handle.replaceInputs({ showHistogram: false });
        expect(handle.visible).toBe(false);
        expect(handle.inputValues()).not.toHaveProperty('typo');
        handle.setVisible(true);
        await Promise.resolve();
        expect(chart.inspect().totals.series).toBe(series - 1);
    });

    it('keeps a replacement made while hiding a native inside its synchronous ready callback', async () => {
        const handle = chart.addNativeIndicator('ppo');
        let series = 0;
        await new Promise<void>((resolve) => handle.on('ready', () => {
            series = chart.inspect().totals.series;
            handle.setVisible(false);
            handle.replaceInputs({ showHistogram: false });
            resolve();
        }));
        handle.setVisible(true);
        await Promise.resolve();
        expect(chart.inspect().totals.series).toBe(series - 1);
    });

    it('can reset to the declared defaults before the first run without modifying a saved preset', async () => {
        const preset = { inputs: { heightPct: 45 } };
        chart.indicatorPresets.setDefault('native:volume', preset);
        const volume = chart.addNativeIndicator('volume', { presetDefault: true });
        expect(volume.inputValues().heightPct).toBe(45);
        volume.replaceInputs({});
        await new Promise<void>((resolve) => volume.on('ready', resolve));
        expect(volume.inputValues().heightPct).toBe(volume.inputs.find((i) => i.key === 'heightPct')!.defval);
        expect(chart.indicatorPresets.defaultOf('native:volume')).toEqual(preset);
    });
});
