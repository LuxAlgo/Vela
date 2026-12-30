import type { VelaWorkspace } from '../../src/workspace';
import { analyzeVantageContext, captureVantageContext } from '../../src/vantage';

export class VantageAiAnalyst {
  constructor(
    private readonly host: HTMLElement,
    private readonly getWorkspace: () => VelaWorkspace,
  ) {}

  async render(): Promise<void> {
    const chart = this.getWorkspace().active.chart;
    const context = captureVantageContext(chart, { bars: 500 });
    const analysis = analyzeVantageContext(context);
    const current = context.latest?.close ?? null;
    this.host.innerHTML = `
      <div class="metric-grid bias">
        <div class="metric"><div class="metric-label">Bias</div><div class="metric-value">${analysis.direction.toUpperCase()}</div></div>
        <div class="metric"><div class="metric-label">Current close</div><div class="metric-value">${current === null ? 'Unavailable' : current.toLocaleString()}</div></div>
        <div class="metric"><div class="metric-label">ATR</div><div class="metric-value">${analysis.volatility.atr?.toLocaleString(undefined, { maximumFractionDigits: 6 }) ?? 'Unavailable'}</div></div>
        <div class="metric"><div class="metric-label">RSI 14</div><div class="metric-value">${analysis.technical.rsi14?.toFixed(2) ?? 'Unavailable'}</div></div>
      </div>
      <ul class="evidence">${analysis.evidence.map((item) => `<li><strong>${item.label}:</strong> ${item.observed}</li>`).join('')}</ul>
      <p class="panel-message"><strong>Limitations</strong><br>${analysis.limitations.join('<br>')}</p>
    `;
  }
}
