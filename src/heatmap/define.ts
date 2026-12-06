// `defineHeatmap`: one call that makes a heatmap type. It registers a native indicator
// (the data side: lifecycle, settings, legend row, persistence) and a renderer layer under
// the same id (the paint side), which is the pairing the plugin SDK already defines for a
// layer-backed indicator. Nothing here is private to the library: a heatmap is built from
// the same two public registries a plugin would use by hand.
import type { InputValue } from '../core/model/inputs';
import {
    registerNativeIndicator,
    unregisterNativeIndicator,
    type NativeIndicator,
    type NativeIndicatorContext,
    type NativeIndicatorDescriptor,
    type NativeIndicatorOutput,
} from '../core/native-indicators/NativeIndicator';
import type { IndicatorStatus, VisibleRange } from '../core/ports/IChartRenderer';
import { registerRendererLayer, unregisterRendererLayer } from '../renderers/native/layers';
import { HeatmapGrid } from './grid';
import { HeatmapLayer, type HeatmapPayload } from './layer';
import { HEATMAP_OVERLAY_ID, HeatmapOverlay } from './overlay';
import type { HeatmapDefinition, HeatmapGridOptions, HeatmapSource, HeatmapSourceContext, HeatmapView } from './types';

type Inputs = Record<string, InputValue>;

function resolveOption<T>(option: T | ((inputs: Readonly<Inputs>) => T) | undefined, inputs: Inputs, fallback: T): T {
    if (option === undefined) return fallback;
    return typeof option === 'function' ? (option as (inputs: Readonly<Inputs>) => T)(inputs) : option;
}

class HeatmapIndicator implements NativeIndicator {
    private ctx: NativeIndicatorContext | null = null;
    private inputs: Inputs = {};
    private readonly grid = new HeatmapGrid();
    private source: HeatmapSource = {};
    private patch: HeatmapView = {};
    private output: NativeIndicatorOutput = {};
    private hidden = false;
    private queued = false;
    private off: (() => void) | null = null;

    constructor(private readonly def: HeatmapDefinition) {}

    start(ctx: NativeIndicatorContext, inputs: Inputs): void {
        this.off?.();
        this.ctx = ctx;
        this.inputs = inputs;
        this.patch = {};
        this.output = {};
        this.hidden = false;
        this.grid.clear();
        this.grid.configure(resolveOption<HeatmapGridOptions>(this.def.grid, inputs, {}));
        this.off = this.grid.onChange(() => this.schedule());
        // The indicator's first output decides which series it has; later ones only update
        // their values. So the source speaks first: what it emits while it starts goes out
        // as that first output, and the legend status it sets follows it.
        let starting = true;
        const pending: { status: IndicatorStatus | null } = { status: null };
        const current = (): Inputs => this.inputs;
        const sourceCtx: HeatmapSourceContext = {
            id: ctx.id,
            symbol: ctx.symbol,
            timeframe: ctx.timeframe,
            live: ctx.live,
            ...(ctx.session !== undefined ? { session: ctx.session } : {}),
            grid: this.grid,
            get inputs() {
                return current();
            },
            bars: () => ctx.bars(),
            data: ctx.data,
            ...(ctx.fetchSeries ? { fetchSeries: ctx.fetchSeries.bind(ctx) } : {}),
            ...(ctx.subscribeSeries ? { subscribeSeries: ctx.subscribeSeries.bind(ctx) } : {}),
            setView: (patch) => {
                const scale = patch.scale ? { ...this.patch.scale, ...patch.scale } : this.patch.scale;
                this.patch = { ...this.patch, ...patch, ...(scale ? { scale } : {}) };
                this.schedule();
            },
            emit: (output) => {
                this.output = output;
                if (!starting && !this.hidden) ctx.emit(output);
            },
            setStatus: (next) => {
                if (starting) pending.status = next;
                else ctx.setStatus(next);
            },
        };
        this.source = this.def.source(sourceCtx) ?? {};
        starting = false;
        ctx.emit(this.output); // the legend row, and the source's lines; the cells are the layer's
        if (pending.status !== null) ctx.setStatus(pending.status);
        this.push();
    }

    onBars(): void {
        this.source.onBars?.();
    }

    onViewport(range: VisibleRange): void {
        this.source.onViewport?.(range);
    }

    setInputs(inputs: Inputs): void {
        this.inputs = inputs;
        if (!this.ctx) return;
        this.grid.configure(resolveOption<HeatmapGridOptions>(this.def.grid, inputs, {}));
        this.source.onInputs?.(inputs);
        this.push();
    }

    suspend(): void {
        this.hidden = true;
        this.source.suspend?.();
        // A hidden indicator leaves the scene, and its layer then paints as an unowned one:
        // an empty channel is what keeps it blank.
        this.ctx?.pushData(undefined);
    }

    resume(): void {
        this.hidden = false;
        // Hiding dropped the indicator's model from the scene. Without it the layer has no
        // owner, and paints on the price pane whatever pane the heatmap lives in.
        this.ctx?.emit(this.output);
        this.source.resume?.();
        this.push();
    }

    stop(): void {
        this.off?.();
        this.off = null;
        this.source.stop?.();
        this.source = {};
        this.ctx?.pushData(undefined);
        this.ctx = null;
    }

    /** Coalesce a burst of grid writes into one push. */
    private schedule(): void {
        if (this.queued) return;
        this.queued = true;
        queueMicrotask(() => {
            this.queued = false;
            this.push();
        });
    }

    private push(): void {
        if (!this.ctx || this.hidden) return;
        const base = resolveOption<HeatmapView>(this.def.view, this.inputs, {});
        const view: HeatmapView = { ...base, ...this.patch };
        // A patched scale changes the members it names and keeps the definition's others.
        if (this.patch.scale) view.scale = { ...base.scale, ...this.patch.scale };
        // A fresh object each time: the channel holds the latest push, and the push is what
        // asks the chart for a frame.
        const payload: HeatmapPayload = { grid: this.grid, view, poke: () => this.schedule() };
        this.ctx.pushData(payload);
    }
}

/**
 * Register a heatmap type. Add it to a chart with `chart.addNativeIndicator(type)`; it then
 * has a legend row, a settings dialog (its `inputs`), a place in the object tree and in
 * saved layouts, like any indicator. Returns the function that unregisters it.
 *
 * Register before the charts are built: a chart picks up the layers registered when it mounts.
 */
export function defineHeatmap(def: HeatmapDefinition): () => void {
    const inputs = def.inputs ?? [];
    registerRendererLayer({
        id: def.type,
        placement: def.placement === 'front' ? 'above-data' : 'below-data',
        create: () => new HeatmapLayer(),
    });
    // One for every heatmap type: the pointer readout and the color bars, over every
    // heatmap wherever the user stacked it.
    registerRendererLayer({ id: HEATMAP_OVERLAY_ID, placement: 'top', repaintOnCursor: true, create: () => new HeatmapOverlay() });

    const pane = def.pane ?? 'price';
    const descriptor: NativeIndicatorDescriptor = {
        type: def.type,
        title: def.title,
        ...(def.shortTitle !== undefined ? { shortTitle: def.shortTitle } : {}),
        paneHint: pane,
        overlay: pane === 'price',
        reactsToViewport: true,
        ...(def.multiInstance ? { multiInstance: true } : {}),
        ...(def.catalog === false ? { catalog: false } : {}),
        inputsSchema: () => inputs.map((i) => ({ ...i })),
        defaultInputs: () => Object.fromEntries(inputs.map((i) => [i.key, i.defval])),
        create: () => new HeatmapIndicator(def),
        ...(def.isSupported ? { isSupported: (symbol, data) => def.isSupported!(symbol, data) } : {}),
    };
    registerNativeIndicator(descriptor);
    return () => {
        unregisterNativeIndicator(def.type);
        unregisterRendererLayer(def.type);
    };
}
