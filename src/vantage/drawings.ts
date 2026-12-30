import type { Vela } from '../Vela';
import type { VantageDrawingPlan, VantageIctLevels, VantageStructure, VantageTradeSetup } from './types';

export class VantageDrawingController {
    private readonly ids = new Set<string>();

    apply(chart: Vela, plan: VantageDrawingPlan): readonly string[] {
        const applied: string[] = [];
        for (const level of plan.levels) {
            const time = chart.getVisibleRange()?.from ?? chart.bars(1)[0]?.time;
            if (time === undefined) continue;
            const drawing = chart.drawings.add('hline', {
                anchors: [{ time, price: level.price }],
                text: {
                    value: level.kind === 'support' ? 'VANTAGE support' : 'VANTAGE resistance',
                    size: 'small',
                    hAlign: 'left',
                    vAlign: 'bottom',
                },
            });
            if (drawing) {
                this.ids.add(drawing.id);
                applied.push(drawing.id);
            }
        }
        return applied;
    }

    remove(chart: Vela): void {
        for (const id of [...this.ids]) chart.drawings.remove(id);
        this.ids.clear();
    }
}

/** The annotation groups the analyst can switch on independently. */
export type VantageAnnotationLayer = 'structure' | 'liquidity' | 'setup' | 'ict';

export interface VantageAnnotationPlan {
    structure?: VantageStructure;
    setup?: VantageTradeSetup;
    ict?: VantageIctLevels;
}

const MAX_ZONES = 3;
const MAX_EVENTS = 4;
const MAX_LEVELS = 6;

/**
 * Draws the analysis onto the chart itself. Every drawing is a real, selectable Vela drawing
 * (so it can be moved, restyled or deleted), and each layer remembers its own ids so switching
 * a layer off removes exactly what it added.
 */
export class VantageAnnotationController {
    private readonly layers = new Map<VantageAnnotationLayer, Set<string>>();

    apply(chart: Vela, layer: VantageAnnotationLayer, plan: VantageAnnotationPlan): number {
        this.remove(chart, layer);
        const ids = new Set<string>();
        const fallbackTime = chart.getVisibleRange()?.from ?? chart.bars(1)[0]?.time;
        const add = (id: string | undefined): void => {
            if (id) ids.add(id);
        };

        if (layer === 'structure' && plan.structure) {
            const { structure } = plan;
            for (const zone of structure.orderBlocks.slice(-MAX_ZONES)) {
                add(chart.drawings.add('orderblock', {
                    anchors: [{ time: zone.time, price: zone.to }],
                    props: { range: 'body' },
                })?.id);
            }
            for (const gap of structure.fairValueGaps.slice(-MAX_ZONES)) {
                add(chart.drawings.add('fairvaluegap', {
                    anchors: [{ time: gap.time, price: (gap.from + gap.to) / 2 }],
                })?.id);
            }
            for (const event of structure.events.slice(-MAX_EVENTS)) {
                if (fallbackTime === undefined) break;
                add(chart.drawings.add('text', {
                    anchors: [{ time: event.time, price: event.price }],
                    text: {
                        value: `${event.kind.toUpperCase()} ${event.direction}`,
                        size: 'small',
                        hAlign: 'left',
                        vAlign: 'bottom',
                    },
                })?.id);
            }
        }

        if (layer === 'liquidity' && plan.structure) {
            for (const pool of plan.structure.liquidity.slice(-MAX_LEVELS)) {
                add(chart.drawings.add('liquidity', {
                    anchors: [{ time: pool.time, price: pool.price }],
                })?.id);
            }
        }

        if (layer === 'setup' && plan.setup && plan.setup.valid) {
            const { setup } = plan;
            const levels: Array<{ price: number | null; label: string }> = [
                { price: setup.entry, label: `VANTAGE entry ${setup.entry ?? ''}` },
                { price: setup.stop, label: `VANTAGE stop ${setup.stop ?? ''}` },
                ...setup.targets.map((target) => ({ price: target.price, label: `VANTAGE ${target.label} ${target.price}` })),
            ];
            for (const level of levels) {
                if (level.price === null || fallbackTime === undefined) continue;
                add(chart.drawings.add('hline', {
                    anchors: [{ time: fallbackTime, price: level.price }],
                    text: { value: level.label, size: 'small', hAlign: 'left', vAlign: 'bottom' },
                })?.id);
            }
        }

        if (layer === 'ict' && plan.ict) {
            const { ict } = plan;
            const levels: Array<{ price: number | null | undefined; label: string }> = [
                { price: ict.previousDay?.high, label: 'PDH' },
                { price: ict.previousDay?.low, label: 'PDL' },
                { price: ict.previousWeek?.high, label: 'PWH' },
                { price: ict.previousWeek?.low, label: 'PWL' },
                { price: ict.previousMonth?.high, label: 'PMH' },
                { price: ict.previousMonth?.low, label: 'PML' },
                { price: ict.dayOpen, label: 'Day open' },
            ];
            for (const level of levels) {
                if (level.price === null || level.price === undefined || fallbackTime === undefined) continue;
                add(chart.drawings.add('hline', {
                    anchors: [{ time: fallbackTime, price: level.price }],
                    text: { value: `VANTAGE ${level.label}`, size: 'small', hAlign: 'left', vAlign: 'bottom' },
                })?.id);
            }
        }

        this.layers.set(layer, ids);
        return ids.size;
    }

    remove(chart: Vela, layer?: VantageAnnotationLayer): void {
        const layers = layer ? [layer] : [...this.layers.keys()];
        for (const name of layers) {
            const ids = this.layers.get(name);
            if (!ids) continue;
            for (const id of ids) chart.drawings.remove(id);
            ids.clear();
            this.layers.delete(name);
        }
    }

    count(layer: VantageAnnotationLayer): number {
        return this.layers.get(layer)?.size ?? 0;
    }
}
