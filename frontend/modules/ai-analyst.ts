import type { VelaWorkspace } from '../../src/workspace';
import {
  VANTAGE_MTF_TIMEFRAMES,
  analyzeVantageBias,
  analyzeVantageContext,
  analyzeVantageIctLevels,
  analyzeVantageSessions,
  analyzeVantageStructure,
  buildVantageSetup,
  captureVantageContext,
  type VantageAnalysis,
  type VantageIctLevels,
  type VantageMultiTimeframeBias,
  type VantageSessionRange,
  type VantageStructure,
  type VantageTradeSetup,
} from '../../src/vantage';
import { loadFrames } from './market-data';

export interface VantageLayerState {
  structure: boolean;
  liquidity: boolean;
  setup: boolean;
  ict: boolean;
}

export interface VantageAnalystSnapshot {
  symbol: string;
  timeframe: string;
  analysis: VantageAnalysis;
  structure: VantageStructure;
  ict: VantageIctLevels;
  sessions: VantageSessionRange[];
  bias: VantageMultiTimeframeBias;
  setup: VantageTradeSetup;
}

const PAPER_BALANCE = 100_000;
const PAPER_RISK_PERCENT = 1;

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character] ?? character);
}

function price(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return value.toLocaleString(undefined, { maximumFractionDigits: 6 });
}

const LAYER_LABELS: Array<{ key: keyof VantageLayerState; label: string }> = [
  { key: 'structure', label: 'Structure' },
  { key: 'liquidity', label: 'Liquidity' },
  { key: 'setup', label: 'Setup' },
  { key: 'ict', label: 'ICT levels' },
];

export class VantageAiAnalyst {
  snapshot: VantageAnalystSnapshot | null = null;

  constructor(
    private readonly host: HTMLElement,
    private readonly getWorkspace: () => VelaWorkspace,
    private readonly options: { layers: VantageLayerState; onLayersChanged: () => void },
  ) {}

  async render(): Promise<void> {
    const chart = this.getWorkspace().active.chart;
    const context = captureVantageContext(chart, { bars: 500 });
    const analysis = analyzeVantageContext(context);
    const structure = analyzeVantageStructure(context.bars);
    const ict = analyzeVantageIctLevels(context.bars);
    const sessions = analyzeVantageSessions(context.bars);
    const symbol = context.market.symbol ?? 'BTCUSDT';
    const frames = await loadFrames(symbol, VANTAGE_MTF_TIMEFRAMES, 200);
    const bias = analyzeVantageBias(frames);
    const setup = buildVantageSetup(structure, {
      price: context.latest?.close ?? 0,
      atr: analysis.volatility.atr,
      bias: bias.bias,
      accountBalance: PAPER_BALANCE,
      riskPercent: PAPER_RISK_PERCENT,
    });

    this.snapshot = { symbol, timeframe: context.market.timeframe ?? '—', analysis, structure, ict, sessions, bias, setup };
    this.paint();
    this.options.onLayersChanged();
  }

  private paint(): void {
    const snapshot = this.snapshot;
    if (!snapshot) return;
    const { analysis, structure, ict, sessions, bias, setup, symbol, timeframe } = snapshot;
    const biasClass = bias.bias === 'bullish' ? 'bull' : bias.bias === 'bearish' ? 'bear' : 'neutral';
    const setupClass = setup.direction === 'long' ? 'bull' : setup.direction === 'short' ? 'bear' : 'neutral';

    this.host.innerHTML = `
      <div class="analyst-head">
        <div>
          <div class="analyst-symbol">${escapeHtml(symbol)} · ${escapeHtml(timeframe)}</div>
          <div class="analyst-bias ${biasClass}">${bias.bias.toUpperCase()} bias · score ${bias.score.toFixed(0)}</div>
        </div>
        <div class="analyst-price">${price(this.price())}</div>
      </div>
      <div class="metric-grid">
        <div class="metric"><div class="metric-label">Structure</div><div class="metric-value">${structure.trend}</div></div>
        <div class="metric"><div class="metric-label">ATR</div><div class="metric-value">${price(analysis.volatility.atr)}</div></div>
        <div class="metric"><div class="metric-label">RSI 14</div><div class="metric-value">${analysis.technical.rsi14 === null ? '—' : analysis.technical.rsi14.toFixed(1)}</div></div>
        <div class="metric"><div class="metric-label">Range</div><div class="metric-value">${structure.range ? structure.range.position : '—'}</div></div>
      </div>

      <div class="layer-row">
        ${LAYER_LABELS.map((layer) => `
          <button class="layer-toggle ${this.options.layers[layer.key] ? 'active' : ''}" type="button" data-layer="${layer.key}">
            ${layer.label}
          </button>`).join('')}
      </div>

      <section class="analyst-block">
        <h3>Trade setup</h3>
        ${setup.valid
          ? `<div class="setup-head ${setupClass}">
              <span class="setup-side">${setup.direction.toUpperCase()}</span>
              <span class="setup-rr">R:R ${setup.riskReward === null ? '—' : setup.riskReward.toFixed(2)}</span>
            </div>
            <table class="data-table setup-table"><tbody>
              <tr><th>Entry</th><td>${price(setup.entry)}</td></tr>
              <tr><th>Stop</th><td>${price(setup.stop)}</td></tr>
              ${setup.targets.map((target) => `<tr><th>${target.label}</th><td>${price(target.price)} <span class="muted">${escapeHtml(target.basis)}</span></td></tr>`).join('')}
              <tr><th>Size</th><td>${setup.sizing?.units === null || setup.sizing === null ? '—' : `${setup.sizing.units.toLocaleString(undefined, { maximumFractionDigits: 4 })} units`} <span class="muted">on ${PAPER_BALANCE.toLocaleString()} at ${PAPER_RISK_PERCENT}% risk</span></td></tr>
            </tbody></table>
            <ul class="evidence">${setup.evidence.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>
            <p class="panel-message">${setup.scenarios.immediate}<br>${setup.scenarios.confirmation}</p>`
          : `<p class="panel-message">No setup: ${setup.scenarios.noTrade.map(escapeHtml).join(' ')}</p>`}
      </section>

      <section class="analyst-block">
        <h3>Multi-timeframe</h3>
        <table class="data-table mtf-table"><thead><tr><th>TF</th><th>Trend</th><th>Break</th><th>RSI</th><th>Chg</th></tr></thead><tbody>
          ${bias.frames.map((frame) => `
            <tr>
              <td>${escapeHtml(frame.timeframe)}</td>
              <td class="${frame.trend === 'bullish' ? 'bull' : frame.trend === 'bearish' ? 'bear' : ''}">${frame.trend}</td>
              <td>${frame.lastEvent ? `${frame.lastEvent.kind.toUpperCase()} ${frame.lastEvent.direction === 'bullish' ? '↑' : '↓'}` : '—'}</td>
              <td>${frame.rsi14 === null ? '—' : frame.rsi14.toFixed(0)}</td>
              <td class="${frame.changePercent >= 0 ? 'bull' : 'bear'}">${frame.changePercent >= 0 ? '+' : ''}${frame.changePercent.toFixed(2)}%</td>
            </tr>`).join('')}
        </tbody></table>
        <ul class="evidence">${bias.summary.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>
      </section>

      <section class="analyst-block">
        <h3>Structure events</h3>
        ${structure.events.length === 0
          ? '<p class="panel-message">No break of structure in the captured bars.</p>'
          : `<ul class="evidence">${structure.events.slice(-6).reverse().map((event) =>
              `<li><strong class="${event.direction === 'bullish' ? 'bull' : 'bear'}">${event.kind.toUpperCase()} ${event.direction}</strong> through ${price(event.level)}</li>`).join('')}</ul>`}
        <p class="panel-message">${structure.orderBlocks.length} order blocks · ${structure.fairValueGaps.length} fair value gaps · ${structure.liquidity.length} liquidity pools</p>
      </section>

      <section class="analyst-block">
        <h3>ICT levels</h3>
        <table class="data-table"><tbody>
          <tr><th>PDH / PDL</th><td>${price(ict.previousDay?.high)} / ${price(ict.previousDay?.low)}</td></tr>
          <tr><th>PWH / PWL</th><td>${price(ict.previousWeek?.high)} / ${price(ict.previousWeek?.low)}</td></tr>
          <tr><th>Day open</th><td>${price(ict.dayOpen)}</td></tr>
          <tr><th>Opening gap</th><td>${price(ict.openingGap)}</td></tr>
        </tbody></table>
        <p class="panel-message">Sessions in ${escapeHtml(ict.timezone)}${sessions.length === 0 ? '' : `: ${sessions.map((session) => `${escapeHtml(session.name)} ${price(session.low)}–${price(session.high)}${session.active ? ' (live)' : ''}`).join(' · ')}`}</p>
      </section>

      <p class="panel-message"><strong>Limitations</strong><br>${analysis.limitations.map(escapeHtml).join('<br>')}</p>
    `;

    this.host.querySelectorAll<HTMLButtonElement>('[data-layer]').forEach((button) => {
      button.addEventListener('click', () => {
        const key = button.dataset.layer as keyof VantageLayerState;
        this.options.layers[key] = !this.options.layers[key];
        button.classList.toggle('active', this.options.layers[key]);
        this.options.onLayersChanged();
      });
    });
  }

  private price(): number | null {
    const last = this.getWorkspace().active.chart.bars(1)[0];
    return last?.close ?? null;
  }
}
