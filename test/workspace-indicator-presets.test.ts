// @vitest-environment jsdom
// Saved indicator settings in a workspace: a template saved or a default set on one chart is
// there on every chart, rides `getState()`, comes back on `applyState()`, and a NEW indicator
// added through the shell starts from the default while one restored from a document doesn't.
import { describe, it, expect, beforeAll, afterEach } from 'vitest';

(globalThis as { CSS?: unknown }).CSS ??= { escape: (v: string) => v };
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
};

import { VelaWorkspace } from '../src/workspace/VelaWorkspace';

beforeAll(() => {
    Element.prototype.animate ??= (() => ({ cancel() {}, finish() {}, addEventListener() {} })) as unknown as Element['animate'];
});

const live: VelaWorkspace[] = [];
afterEach(() => {
    for (const ws of live.splice(0)) ws.destroy();
});

function mountWorkspace(opts: Record<string, unknown>): VelaWorkspace {
    const host = document.createElement('div');
    document.body.append(host);
    const ws = new VelaWorkspace(host, opts as never);
    live.push(ws);
    return ws;
}

const SMA = 'native:sma';
const lengthOf = (ws: VelaWorkspace, cell: string): unknown =>
    ws.cell(cell)!.chart.indicators().find((h) => h.nativeType === 'sma')?.inputValues().length;

describe('saved indicator settings in a workspace', () => {
    it('a template saved on one chart is offered on every chart', () => {
        const ws = mountWorkspace({ layout: '2h' });
        ws.cell('c1')!.chart.indicatorPresets.saveTemplate(SMA, 'Fast', { inputs: { length: 9 } });
        expect(ws.cell('c2')!.chart.indicatorPresets.templates(SMA).map((t) => t.name)).toEqual(['Fast']);
    });

    it('the saved settings survive a save and a restore into a fresh workspace', () => {
        const first = mountWorkspace({ layout: '1' });
        first.cell('c1')!.chart.indicatorPresets.setDefault(SMA, { inputs: { length: 50 } });
        const saved = JSON.parse(JSON.stringify(first.getState()));
        expect(saved.indicatorPresets).toEqual({ [SMA]: { default: { inputs: { length: 50 } } } });

        const second = mountWorkspace({ layout: '1' });
        second.applyState(saved);
        expect(second.cell('c1')!.chart.indicatorPresets.defaultOf(SMA)).toEqual({ inputs: { length: 50 } });
    });

    it('a document with empty saved settings clears them; one without the field leaves them', () => {
        const ws = mountWorkspace({ layout: '1' });
        ws.cell('c1')!.chart.indicatorPresets.setDefault(SMA, { inputs: { length: 50 } });
        const { indicatorPresets: _drop, ...without } = ws.getState();
        ws.applyState(without);
        expect(ws.cell('c1')!.chart.indicatorPresets.defaultOf(SMA)).not.toBeNull();
        ws.applyState({ ...without, indicatorPresets: {} });
        expect(ws.cell('c1')!.chart.indicatorPresets.defaultOf(SMA)).toBeNull();
        expect(ws.getState().indicatorPresets).toBeUndefined();
    });

    it('a new indicator added through the shell starts from the default only when asked to', () => {
        const ws = mountWorkspace({ layout: '2h' });
        ws.cell('c1')!.chart.indicatorPresets.setDefault(SMA, { inputs: { length: 50 } });
        ws.setActiveCell('c1');
        ws.context().addNativeIndicator('sma', { presetDefault: true });
        expect(lengthOf(ws, 'c1')).toBe(50);
        ws.setActiveCell('c2');
        ws.context().addNativeIndicator('sma');
        expect(lengthOf(ws, 'c2')).toBe(20); // SMA's own default
    });

    it('an indicator restored with a document keeps its own values, not the default', () => {
        const first = mountWorkspace({ layout: '1' });
        first.context().addNativeIndicator('sma'); // left at its own length: the document stores no value for it
        const saved = JSON.parse(JSON.stringify(first.getState()));

        const second = mountWorkspace({ layout: '1' });
        second.cell('c1')!.chart.indicatorPresets.setDefault(SMA, { inputs: { length: 50 } });
        second.applyState({ ...saved, indicatorPresets: second.getState().indicatorPresets });
        expect(lengthOf(second, 'c1')).toBe(20);
    });
});
