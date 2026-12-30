import type { VelaWorkspace } from '../../src/workspace';
import {
  VantageDrawingController,
  buildSupportResistancePlan,
  captureVantageContext,
} from '../../src/vantage';

export class VantageAnnotations {
  private readonly controller = new VantageDrawingController();

  constructor(private readonly getWorkspace: () => VelaWorkspace) {}

  previewSupportResistance(): readonly string[] {
    const workspace = this.getWorkspace();
    const chart = workspace.active.chart;
    const context = captureVantageContext(chart, { bars: 500 });
    return this.controller.apply(chart, buildSupportResistancePlan(context));
  }

  clear(): void {
    this.controller.remove(this.getWorkspace().active.chart);
  }
}
