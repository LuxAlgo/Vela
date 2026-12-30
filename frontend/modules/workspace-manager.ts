import { VelaWorkspace } from '../../src/workspace';
import type { WorkspaceState } from '../../src/state/document';
import { VantageBackendProvider } from './market-provider';

export class VantageWorkspaceManager {
  readonly workspace: VelaWorkspace;
  private readonly stateKey = 'vantage-workspace-state';

  constructor(private readonly host: HTMLElement) {
    this.workspace = new VelaWorkspace(host, {
      layout: '4',
      symbol: 'BTCUSDT',
      timeframe: '60',
      live: true,
      theme: 'dark',
      autofocus: true,
      persist: true,
      providers: { 'vantage-market': () => new VantageBackendProvider() },
      sync: { viewport: true, crosshair: true, timeframe: true },
      drawings: { toolbar: false },
      topbar: { left: [], right: [] },
      bottombar: true,
      statusline: true,
      watermark: true,
      drawingToolbar: false,
    });

    const restored = localStorage.getItem(this.stateKey);
    if (restored) {
      try {
        this.workspace.applyState(JSON.parse(restored) as WorkspaceState);
      } catch {
        localStorage.removeItem(this.stateKey);
      }
    }
  }

  get activeChart() {
    return this.workspace.active.chart;
  }

  setSymbol(symbol: string): void {
    this.workspace.active.setSymbol(symbol.toUpperCase());
  }

  setTimeframe(timeframe: string): void {
    this.workspace.active.setTimeframe(timeframe);
  }

  setLayout(layout: string): void {
    this.workspace.setLayout(layout);
  }

  setTheme(theme: 'dark' | 'light'): void {
    this.workspace.setTheme(theme);
  }

  saveLayout(): void {
    localStorage.setItem(this.stateKey, JSON.stringify(this.workspace.getState()));
  }

  armDrawingTool(tool: 'cursor' | 'trendline' | 'hline' | 'ray' | 'fib-retracement' | 'box' | 'ellipse' | 'freehand' | 'text-label'): void {
    this.activeChart.drawings.setTool(tool === 'cursor' ? null : tool);
  }

  clearDrawings(): void {
    this.activeChart.drawings.clear();
  }
}
