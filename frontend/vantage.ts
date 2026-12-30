import './vantage.css';
import { VantageWorkspaceManager } from './modules/workspace-manager';
import { VantageAiAnalyst, type VantageLayerState } from './modules/ai-analyst';
import { VantageAnnotations } from './modules/annotations';
import { fetchWatchlistTickers, VANTAGE_WATCHLIST } from './modules/trading-intelligence';

const app = document.querySelector<HTMLDivElement>('#app')!;
app.innerHTML = `
  <main class="vantage-app">
    <header class="vantage-topbar">
      <div class="brand"><span class="brand-mark">V</span><span>VANTAGE</span></div>
      <input class="top-search" id="symbol-search" value="BTCUSDT" aria-label="Symbol" spellcheck="false" />
      <select class="top-select" id="timeframe-select" aria-label="Timeframe">
        ${[['1','1m'],['3','3m'],['5','5m'],['15','15m'],['30','30m'],['45','45m'],['60','1H'],['120','2H'],['240','4H'],['D','1D'],['W','1W'],['M','1M']]
          .map(([value,label]) => `<option value="${value}">${label}</option>`).join('')}
      </select>
      <select class="top-select" id="layout-select" aria-label="Layout">
        <option value="1">1 chart</option><option value="2h">2 charts</option><option value="2v">2 vertical</option>
        <option value="4" selected>2 x 2</option><option value="6">6 charts</option><option value="8">8 charts</option>
      </select>
      <span class="top-spacer"></span>
      <button class="top-button" id="ai-toggle" type="button">AI</button>
      <button class="top-button" id="save-layout" type="button">Save</button>
      <button class="top-button" id="theme-toggle" type="button">Theme</button>
    </header>
    <section class="vantage-main">
      <nav class="vantage-tools" id="drawing-tools" aria-label="Drawing tools"></nav>
      <div class="workspace-wrap"><div id="workspace"></div></div>
      <aside class="intelligence open" id="intelligence">
        <div class="panel-tabs">
          <button class="panel-tab active" data-panel="ai">AI Analyst</button>
          <button class="panel-tab" data-panel="watchlist">Watchlist</button>
          <button class="panel-tab" data-panel="alerts">Alerts</button>
          <button class="panel-tab" data-panel="journal">Journal</button>
        </div>
        <div class="panel-body" id="panel-body"></div>
      </aside>
      <section class="bottom-panel">
        <div class="bottom-tabs">
          ${['Positions','Orders','Trade History','Account','Strategy Tester','Market Scanner','Economic Calendar','News','Trade Journal'].map((label,i) =>
            `<button class="bottom-tab ${i === 0 ? 'active' : ''}" data-bottom="${label}">${label}</button>`).join('')}
        </div>
        <div class="bottom-body" id="bottom-body"></div>
      </section>
    </section>
  </main>
`;

const workspaceHost = document.querySelector<HTMLDivElement>('#workspace')!;
const workspaceManager = new VantageWorkspaceManager(workspaceHost);
const timeframeSelect = document.querySelector<HTMLSelectElement>('#timeframe-select')!;

/** The control follows the active chart's interval (the workspace boots on 1H, not the first option). */
function syncTimeframeSelect(): void {
  const timeframe = workspaceManager.activeChart.market.timeframe;
  if (timeframe) timeframeSelect.value = timeframe;
}
const workspace = () => workspaceManager.workspace;
const layers: VantageLayerState = { structure: false, liquidity: false, setup: false, ict: false };
const annotations = new VantageAnnotations(workspace);
const aiAnalyst = new VantageAiAnalyst(document.querySelector<HTMLDivElement>('#panel-body')!, workspace, {
  layers,
  onLayersChanged: () => applyLayers(),
});
(window as unknown as { __vantage: typeof workspaceManager }).__vantage = workspaceManager;

/** Reconciles the chart's annotation layers with the analyst's toggles. */
function applyLayers(): void {
  const snapshot = aiAnalyst.snapshot;
  if (!snapshot) return;
  const plan = { structure: snapshot.structure, setup: snapshot.setup, ict: snapshot.ict };
  (Object.keys(layers) as Array<keyof VantageLayerState>).forEach((layer) => {
    if (layers[layer]) annotations.apply(layer, plan);
    else annotations.clearLayer(layer);
  });
}

const toolDefinitions = [
  ['cursor','⌖','cursor'],
  ['crosshair','＋','crosshair'],
  ['trendline','╱','trendline'],
  ['hline','—','hline'],
  ['ray','↗','ray'],
  ['fib','F','fib-retracement'],
  ['box','□','box'],
  ['ellipse','○','ellipse'],
  ['brush','⌁','freehand'],
  ['text','T','text-label'],
] as const;

const tools = document.querySelector<HTMLDivElement>('#drawing-tools')!;
tools.innerHTML = toolDefinitions.map(([id,label,tool]) =>
  `<button class="tool-button" type="button" data-tool="${tool}" title="${id}">${label}</button>`).join('') +
  `<button class="tool-button" type="button" data-action="clear" title="Delete drawings">⌫</button>` +
  `<button class="tool-button" type="button" data-action="annotation" title="Preview VANTAGE levels">A</button>`;

tools.addEventListener('click', (event) => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button');
  if (!button) return;
  document.querySelectorAll('.tool-button').forEach((item) => item.classList.remove('active'));
  if (button.dataset.action === 'clear') {
    workspaceManager.clearDrawings();
    annotations.clear();
    (Object.keys(layers) as Array<keyof VantageLayerState>).forEach((key) => { layers[key] = false; });
    void aiAnalyst.render();
    return;
  }
  if (button.dataset.action === 'annotation') {
    button.classList.add('active');
    annotations.previewSupportResistance();
    return;
  }
  if (button.dataset.tool === 'crosshair') {
    workspaceManager.activeChart.drawings.setMode(null);
    return;
  }
  button.classList.add('active');
  const tool = button.dataset.tool;
  if (tool) workspaceManager.armDrawingTool(tool as Parameters<typeof workspaceManager.armDrawingTool>[0]);
});

document.querySelector<HTMLInputElement>('#symbol-search')!.addEventListener('change', (event) => {
  const symbol = event.currentTarget instanceof HTMLInputElement ? event.currentTarget.value.trim() : '';
  if (symbol) workspaceManager.setSymbol(symbol);
});
timeframeSelect.addEventListener('change', (event) => {
  workspaceManager.setTimeframe((event.currentTarget as HTMLSelectElement).value);
});
document.querySelector<HTMLSelectElement>('#layout-select')!.addEventListener('change', (event) => {
  workspaceManager.setLayout((event.currentTarget as HTMLSelectElement).value);
});
document.querySelector<HTMLButtonElement>('#save-layout')!.addEventListener('click', () => {
  workspaceManager.saveLayout();
  const button = document.querySelector<HTMLButtonElement>('#save-layout')!;
  button.textContent = 'Saved';
  setTimeout(() => { button.textContent = 'Save'; }, 1200);
});
document.querySelector<HTMLButtonElement>('#theme-toggle')!.addEventListener('click', () => {
  const light = document.body.classList.toggle('light');
  workspaceManager.setTheme(light ? 'light' : 'dark');
});

const panelBody = document.querySelector<HTMLDivElement>('#panel-body')!;
let activePanel = 'ai';

async function renderWatchlist(): Promise<void> {
  panelBody.innerHTML = '<p class="panel-message">Loading real market prices…</p>';
  const tickers = await fetchWatchlistTickers();
  panelBody.innerHTML = tickers.map((ticker) => `
    <button class="watch-row" type="button" data-symbol="${ticker.symbol}">
      <span class="watch-symbol">${ticker.symbol}</span>
      <span class="watch-price">${Number(ticker.price).toLocaleString()}</span>
      <span class="watch-change ${ticker.changePercent >= 0 ? 'bull' : 'bear'}">${ticker.changePercent >= 0 ? '+' : ''}${ticker.changePercent.toFixed(2)}%</span>
    </button>`).join('');
  panelBody.querySelectorAll<HTMLButtonElement>('[data-symbol]').forEach((button) => {
    button.addEventListener('click', () => workspaceManager.setSymbol(button.dataset.symbol!));
  });
}

async function switchPanel(name: string): Promise<void> {
  activePanel = name;
  document.querySelectorAll('.panel-tab').forEach((item) => item.classList.toggle('active', item.getAttribute('data-panel') === name));
  if (name === 'ai') await aiAnalyst.render();
  if (name === 'watchlist') await renderWatchlist();
  if (name === 'alerts') panelBody.innerHTML = '<p class="panel-message">Alerts require configured live rules. No alert rules are active.</p>';
  if (name === 'journal') {
    const response = await fetch('/api/paper/account');
    if (!response.ok) {
      panelBody.innerHTML = '<p class="panel-message">Paper journal backend unavailable.</p>';
    } else {
      const account = await response.json();
      panelBody.innerHTML = `
        <div class="metric-grid">
          <div class="metric"><div class="metric-label">Paper balance</div><div class="metric-value">${Number(account.balance).toLocaleString()}</div></div>
          <div class="metric"><div class="metric-label">Filled orders</div><div class="metric-value">${account.orders.length}</div></div>
        </div>
        <p class="panel-message">Paper journal only. No live broker or live order execution is enabled.</p>`;
    }
  }
}

document.querySelectorAll<HTMLButtonElement>('.panel-tab').forEach((tab) =>
  tab.addEventListener('click', () => void switchPanel(tab.dataset.panel ?? 'ai')));

const aiToggle = document.querySelector<HTMLButtonElement>('#ai-toggle')!;
aiToggle.addEventListener('click', () => {
  document.querySelector('#intelligence')!.classList.toggle('open');
  aiToggle.classList.toggle('active');
});

const bottomBody = document.querySelector<HTMLDivElement>('#bottom-body')!;
async function renderBottom(name: string): Promise<void> {
  const paperNames = ['Positions','Orders','Trade History','Account','Trade Journal'];
  if (paperNames.includes(name)) {
    const response = await fetch('/api/paper/account');
    if (!response.ok) {
      bottomBody.innerHTML = '<p class="panel-message">Paper trading backend unavailable.</p>';
      return;
    }
    const account = await response.json();
    if (name === 'Account') {
      bottomBody.innerHTML = `
        <div class="paper-grid">
          <div class="metric-grid">
            <div class="metric"><div class="metric-label">Paper balance</div><div class="metric-value">${Number(account.balance).toLocaleString()}</div></div>
            <div class="metric"><div class="metric-label">Mode</div><div class="metric-value">Manual paper</div></div>
          </div>
          <form class="paper-form" id="paper-form">
            <input id="paper-symbol" value="${workspaceManager.activeChart.market.symbol ?? 'BTCUSDT'}" aria-label="Paper symbol" />
            <input id="paper-quantity" type="number" min="0.0001" step="any" value="0.001" aria-label="Quantity" />
            <div class="paper-actions">
              <button class="buy" type="submit" name="side" value="buy">Buy at live price</button>
              <button class="sell" type="submit" name="side" value="sell">Sell at live price</button>
            </div>
          </form>
        </div>`;
      const form = document.querySelector<HTMLFormElement>('#paper-form')!;
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        const submitter = (event as SubmitEvent).submitter as HTMLButtonElement | null;
        const symbol = document.querySelector<HTMLInputElement>('#paper-symbol')!.value.trim().toUpperCase();
        const quantity = Number(document.querySelector<HTMLInputElement>('#paper-quantity')!.value);
        const orderResponse = await fetch('/api/paper/order', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ symbol, quantity, side: submitter?.value ?? 'buy' }),
        });
        const payload = await orderResponse.json();
        if (!orderResponse.ok) {
          bottomBody.insertAdjacentHTML('beforeend', `<p class="panel-message bear">${payload.error}</p>`);
        } else {
          await renderBottom('Account');
        }
      });
      return;
    }
    if (name === 'Positions') {
      bottomBody.innerHTML = '<p class="panel-message">No live positions. Paper positions are not open in the initial release.</p>';
      return;
    }
    const rows = account.orders as Array<{id:string,symbol:string,side:string,quantity:number,price:number,createdAt:number}>;
    bottomBody.innerHTML = rows.length === 0
      ? '<p class="panel-message">No paper orders yet.</p>'
      : `<table class="data-table"><thead><tr><th>Time</th><th>Symbol</th><th>Side</th><th>Quantity</th><th>Price</th></tr></thead><tbody>${rows.map((row) => `<tr><td>${new Date(row.createdAt).toLocaleTimeString()}</td><td>${row.symbol}</td><td>${row.side}</td><td>${row.quantity}</td><td>${row.price.toLocaleString()}</td></tr>`).join('')}</tbody></table>`;
    return;
  }
  if (name === 'Strategy Tester') {
    bottomBody.innerHTML = '<p class="panel-message">Chart replay and the existing indicator engine are available. Strategy execution requires an explicit strategy definition.</p>';
    return;
  }
  if (name === 'Market Scanner') {
    bottomBody.innerHTML = '<p class="panel-message">Loading real Binance market movement…</p>';
    const tickers = await fetchWatchlistTickers([...VANTAGE_WATCHLIST]);
    bottomBody.innerHTML = tickers.length
      ? `<table class="data-table"><thead><tr><th>Symbol</th><th>Price</th><th>24h change</th><th>Volume</th></tr></thead><tbody>${tickers.map((ticker) => `<tr><td>${ticker.symbol}</td><td>${ticker.price.toLocaleString()}</td><td class="${ticker.changePercent >= 0 ? 'bull' : 'bear'}">${ticker.changePercent.toFixed(2)}%</td><td>${ticker.volume.toLocaleString()}</td></tr>`).join('')}</tbody></table>`
      : '<p class="panel-message">No market scanner data is currently available.</p>';
    return;
  }
  bottomBody.innerHTML = `<p class="panel-message">${name} requires a configured external provider. No fabricated events are displayed.</p>`;
}

document.querySelectorAll<HTMLButtonElement>('.bottom-tab').forEach((tab) =>
  tab.addEventListener('click', () => {
    document.querySelectorAll('.bottom-tab').forEach((item) => item.classList.remove('active'));
    tab.classList.add('active');
    void renderBottom(tab.dataset.bottom ?? 'Positions');
  }));

workspaceManager.workspace.on('cell:active', () => { syncTimeframeSelect(); void switchPanel(activePanel); });
workspaceManager.workspace.on('layout:changed', () => void switchPanel(activePanel));
for (const cell of workspaceManager.workspace.cells()) {
  cell.chart.on('load:end', () => void switchPanel(activePanel));
  cell.chart.on('market:changed', () => { syncTimeframeSelect(); void switchPanel(activePanel); });
}
workspaceManager.workspace.on('cell:created', ({ id }) => {
  const cell = workspaceManager.workspace.cell(id);
  if (!cell) return;
  cell.chart.on('load:end', () => void switchPanel(activePanel));
  cell.chart.on('market:changed', () => { syncTimeframeSelect(); void switchPanel(activePanel); });
});

syncTimeframeSelect();
void switchPanel('ai');
void renderBottom('Positions');
