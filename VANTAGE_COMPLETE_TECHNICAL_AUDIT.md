# VANTAGE complete technical audit

This audit answers three questions about the repository as it stands on this branch:

1. What does VelaCharts already do, and where is the proof?
2. How does each of those capabilities map onto the VANTAGE architecture?
3. What is missing, blocked, or unverified?

The exhaustive capability list with per-feature evidence is
`VANTAGE_FEATURE_INVENTORY.md`. Per-feature status is `VANTAGE_IMPLEMENTATION_TRACKER.md`.
Current gate results are `VANTAGE_TEST_REPORT.md`.

## Repository identity

The repository implements Vela, an Apache-2.0 charting library: a headless core, a native
renderer, swappable data providers and scripting engines, a vanilla UI kit, a
batteries-included workspace, and a public plugin SDK. It is not a VANTAGE application
server, database, authentication service or broker terminal.

VANTAGE is an application built **on top of** that library inside the same repository:

- `src/vantage/` — the intelligence layer, shipped to consumers as the
  `@luxalgo/vela/vantage` subpath.
- `frontend/` — the terminal that composes the workspace, the analyst panel and annotation
  layers.
- `backend/` — a stateless market-data proxy plus an in-memory paper ledger.

Nothing in the library was forked to make VANTAGE work: the application consumes the same
public ports a third-party host would.

## Capability map: VelaCharts layer → VANTAGE layer

| VelaCharts layer | Public surface | VANTAGE consumer | Notes |
| --- | --- | --- | --- |
| Core data model | `Vela`, `BarStore`, `CachingDataFeed`, `MultiProviderFeed` | Every chart cell in the terminal | Bars captured defensively by `captureVantageContext` |
| Data providers | `DataProvider` port, `chart.data.registerProvider` | `VantageBackendProvider` (`frontend/modules/market-provider.ts`) | Provider name `vantage`; Binance public data behind it |
| Renderer | `IChartRenderer`, native WebGL2 + canvas2d | Chart cells, annotation layers | Layers are ordinary renderer layers, no renderer change |
| Indicator engine | `ScriptingEngine` port (no engine bundled), native indicator catalog | `analyzeVantageTechnical` computes its own values | VANTAGE does not depend on an engine being installed |
| Drawings | `defineDrawing` registry, `DrawingController` | User drawings plus `VantageAnnotationController` | Annotation layers are owned and removable |
| Workspace | `VelaWorkspace`, layouts, sync, persistence | `VantageWorkspaceManager` | 2×2 default grid, viewport/crosshair/timeframe sync |
| Widget shell | topbar, bottombar, statusline, watermark, panel dock | Shell chrome kept, topbar replaced | `topbar: { left: [], right: [] }`, `drawingToolbar: false` |
| UI kit | `@luxalgo/vela-ui` components and tokens | Not used by the terminal | The terminal ships its own CSS (`frontend/vantage.css`) |
| Plugin SDK | chart types, layers, indicators, drawings, widget actions | Not used yet | The intelligence layer needs no new registry hole |

## Intelligence pipeline

```
market server (Binance public REST + SSE)
        │  /api/market/history, /api/market/stream
        ▼
VantageBackendProvider ──► Vela workspace cell (bars, panes, legend)
        │
        ▼
captureVantageContext(chart, { bars: 500 })      src/vantage/context.ts
        │
        ├── validateVantageBars                    src/vantage/validation.ts
        ├── analyzeVantageContext                  src/vantage/analysis.ts   → trend, ATR, S/R
        ├── analyzeVantageTechnical                src/vantage/technical.ts  → EMA/RSI/MACD/BB/volume
        ├── analyzeVantageStructure                src/vantage/structure.ts  → swings, BOS/CHOCH, OB, FVG, liquidity, range
        ├── analyzeVantageIctLevels + Sessions     src/vantage/ict.ts        → PDH/PDL, PWH/PWL, gap, OTE, sessions
        ├── analyzeVantageBias (9 frames)          src/vantage/multitimeframe.ts
        └── buildVantageSetup                      src/vantage/setup.ts      → entry, stop, targets, R:R, size
        │
        ▼
frontend/modules/ai-analyst.ts  → panel markup
frontend/modules/annotations.ts → VantageAnnotationController layers on the active cell
```

Every stage is deterministic and local. No stage calls a model, a broker or a paid API, and
no stage writes to the chart without an explicit layer toggle.

## Application surfaces

Frontend (`frontend/`):

- Brand topbar: symbol input, timeframe select, layout select, AI toggle, Save, Theme.
- Tool row: nine drawing tools, clear-all, and a level-preview action.
- 2×2 Vela workspace, default `BTCUSDT` on `60`, live, persisted under
  `vantage-workspace-state`.
- Intelligence panel: AI Analyst, Watchlist, Alerts, Journal.
- Bottom panel: Positions, Orders, Trade History, Account, Strategy Tester, Market Scanner,
  Economic Calendar, News, Trade Journal.

Backend (`backend/market-server.mjs`), all under `/api`:

| Route | Behaviour |
| --- | --- |
| `GET /health` | Status, live provider name, paper-trading flag |
| `GET /market/history` | Binance klines for a symbol and interval |
| `GET /market/ticker` | 24-hour ticker |
| `GET /market/symbols` | Symbol list |
| `GET /market/info` | Symbol facts (tick size, session, timezone) |
| `GET /market/stream` | Server-sent events of the live bar |
| `GET /paper/account` | In-memory balance, orders, positions |
| `POST /paper/order` | Market-price paper fill, balance-guarded |

## Conformance with the library's own rules

- **Core stays headless.** The intelligence layer imports only `src/core` and `src/vantage`
  types; no `window`, DOM or network access appears under `src/vantage/`.
- **No scripting engine added.** VANTAGE computes in TypeScript rather than executing a
  script, so the Apache-2.0 boundary and the lint ACL that bans `pinets` are untouched.
- **No fork of internals.** Annotations go through the public drawing controller; the market
  provider goes through the public `DataProvider` port; the terminal uses documented
  workspace options.
- **Attribution preserved.** The workspace watermark stays enabled.
- **Interface text.** New chart-facing strings go through `msg(...)`; the terminal's own
  panel copy is plain English in `frontend/`, which is application code, not library UI.

## Verification performed

- Gate: `npm run test` → 320 files / 4,025 tests passed; `npm run typecheck` → clean;
  `npm run lint` → clean with the existing CSS baseline; `npx tsup` → clean;
  `npm run build:vantage` → clean. Details in `VANTAGE_TEST_REPORT.md`.
- Live stack: `/api/health` returned `{"status":"ok","liveProvider":"Binance","paperTrading":true}`;
  history returned real bars; ticker, symbols and info returned live values.
- Paper ledger: one `POST /api/paper/order` filled at the live last price and debited the
  paper balance; the ledger was reset afterwards by restarting the service, leaving
  `{"balance":100000,"orders":[],"positions":[]}`.
- Browser: the terminal was verified in the preview — four cells with 500 bars each, a
  computed bias, structure events, a trade setup, layer toggles drawing and clearing
  annotations, and a timeframe switch reloading data.

## Gaps and risks

- **Not surfaced yet:** indicator picker/presets, replay control, heatmap, compare overlay,
  volume profile, screenshot, object tree. All exist in the library; the terminal does not
  expose them. Full list in the inventory's gap register.
- **Paper trading is thin:** fills are recorded and the balance moves, but there are no
  positions, no chart marks, no commissions, and the ledger resets when the server restarts.
- **No committed browser test suite:** the terminal is verified with scripted preview probes
  per change, not by a CI browser suite.
- **Live data depends on outbound network access** to Binance's public endpoints. When they
  are unreachable the charts stay empty; nothing is fabricated.
- **Build memory:** the declaration build (`tsup` dts step) exceeds the default Node worker
  heap in this sandbox and needs `NODE_OPTIONS=--max-old-space-size=6144`. This is an
  environment constraint, not a code defect.

## Not present

No user database, authentication service, broker credential store, autonomous trade engine,
news service, economic-calendar service, MT5 terminal bridge or strategy/backtest engine is
present. The repository also intentionally ships no scripting engine implementation.

## Security and safety

VANTAGE calculations remain local and descriptive. Drawing application requires a host
action. No live order execution or broker account access is implemented or enabled. The
market server holds no credentials and no persistent state.
