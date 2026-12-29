import type { Vela } from '../Vela';
import type { VantageDrawingPlan } from './types';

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
