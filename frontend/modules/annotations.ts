import type { VelaWorkspace } from '../../src/workspace';
import {
  VantageAnnotationController,
  VantageDrawingController,
  buildSupportResistancePlan,
  captureVantageContext,
  type VantageAnnotationLayer,
  type VantageAnnotationPlan,
} from '../../src/vantage';

export class VantageAnnotations {
  private readonly controller = new VantageAnnotationController();
  private readonly supportResistance = new VantageDrawingController();

  constructor(private readonly getWorkspace: () => VelaWorkspace) {}

  previewSupportResistance(): readonly string[] {
    const workspace = this.getWorkspace();
    const chart = workspace.active.chart;
    const context = captureVantageContext(chart, { bars: 500 });
    return this.supportResistance.apply(chart, buildSupportResistancePlan(context));
  }

  apply(layer: VantageAnnotationLayer, plan: VantageAnnotationPlan): number {
    return this.controller.apply(this.getWorkspace().active.chart, layer, plan);
  }

  count(layer: VantageAnnotationLayer): number {
    return this.controller.count(layer);
  }

  clearLayer(layer: VantageAnnotationLayer): void {
    this.controller.remove(this.getWorkspace().active.chart, layer);
  }

  clear(): void {
    const chart = this.getWorkspace().active.chart;
    this.controller.remove(chart);
    this.supportResistance.remove(chart);
  }
}
