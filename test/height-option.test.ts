// `height` on a bare chart: the option is part of `VelaOptions` (the workspace omits it on
// purpose, since its layout sizes the cells), so a chart created with it must size its host.
// Without it the host keeps whatever height the page's own CSS gives it.
import { describe, it, expect, afterEach } from 'vitest';
import { Vela } from '../src/index';
import type {
    IChartRenderer,
    RendererCapabilities,
    IndicatorRenderHandle,
    CrosshairEvent,
    ClickEvent,
    InputChangeEvent,
    VisibleRange,
} from '../src/core/ports/IChartRenderer';
import type { OHLCV } from '../src/core/model/ohlcv';
import type { Pane } from '../src/core/model/scene';
import type { IndicatorModel } from '../src/core/model/indicator';
import type { ScenePatch } from '../src/core/model/patch';
import type { InputValue } from '../src/core/model/inputs';
import type { Unsubscribe } from '../src/core/util/types';

class FakeRenderer implements IChartRenderer {
    readonly capabilities: RendererCapabilities = {
        panes: true,
        paneManagement: false,
        fills: 'primitive',
        bgcolor: 'primitive',
        hline: 'native',
        markers: true,
        barcolor: 'approximated',
        perPointColor: true,
        drawings: true,
        userDrawings: false,
        tables: true,
        inputsUI: true,
    };
    readonly name = 'fake';
    readonly features: readonly string[] = [];
    applyFeature(): void {}
    readFeature(): unknown {
        return undefined;
    }
    mount(): void {}
    setTheme(): void {}
    resize(): void {}
    destroy(): void {}
    setBars(_bars: OHLCV[]): void {}
    setLoading(_loading: boolean): void {}
    updateBar(_bar: OHLCV): void {}
    ensurePane(_p: Pane): void {}
    removePane(): void {}
    mountIndicator(model: IndicatorModel): IndicatorRenderHandle {
        return { id: model.id };
    }
    updateIndicator(_h: IndicatorRenderHandle, _p: ScenePatch): void {}
    removeIndicator(): void {}
    setIndicatorInputs(_h: IndicatorRenderHandle, _v: Record<string, InputValue>): void {}
    setIndicatorVisible(): void {}
    onInputChange(_cb: (e: InputChangeEvent) => void): Unsubscribe {
        return () => {};
    }
    onRemoveIndicator(_cb: (id: string) => void): Unsubscribe {
        return () => {};
    }
    onCrosshairMove(_cb: (e: CrosshairEvent) => void): Unsubscribe {
        return () => {};
    }
    onClick(_cb: (e: ClickEvent) => void): Unsubscribe {
        return () => {};
    }
    getVisibleRange(): VisibleRange | null {
        return null;
    }
    setVisibleRange(): void {}
    onViewportChange(_cb: (r: VisibleRange) => void): Unsubscribe {
        return () => {};
    }
}

const charts: Vela[] = [];
function chartIn(host: { style: { height: string } }, height?: number | string): Vela {
    const chart = new Vela(
        host as HTMLElement,
        { bars: 10, volume: false, ...(height === undefined ? {} : { height }) },
        { renderer: new FakeRenderer(), engines: [] },
    );
    charts.push(chart);
    return chart;
}

afterEach(() => {
    for (const c of charts.splice(0)) c.destroy();
});

describe('height option', () => {
    it('sizes the host in pixels when given a number', () => {
        const host = { style: { height: '' } };
        chartIn(host, 480);
        expect(host.style.height).toBe('480px');
    });

    it('passes a CSS length through unchanged', () => {
        const host = { style: { height: '' } };
        chartIn(host, '60vh');
        expect(host.style.height).toBe('60vh');
    });

    it("leaves the host's own height alone when omitted", () => {
        const host = { style: { height: '320px' } };
        chartIn(host);
        expect(host.style.height).toBe('320px');
    });
});
