# VelaCharts feature inventory mapped to VANTAGE

This inventory lists every capability the repository ships today, the source and test that
prove it exists, and where that capability sits in the VANTAGE architecture: whether the
VANTAGE application surfaces it, keeps it available to the library only, extends it, or does
not have it at all.

Read it with the two companion documents:

- `VANTAGE_COMPLETE_TECHNICAL_AUDIT.md` — what the repository is, what it is not, and the
  security/safety posture.
- `VANTAGE_IMPLEMENTATION_TRACKER.md` — per-feature implementation and verification status.

## How this inventory was produced

- Every directory under `src/`, `frontend/`, `backend/`, `packages/` and `test/` was listed,
  and each capability below cites the module that implements it plus the test that covers it.
- Counts are read from source: 321 test files (`test/*.test.ts`), 93 classic indicator specs
  (`grep ': ClassicIndicatorSpec = {' src/core/native-indicators/classics`), 79 built-in
  drawing types (`grep -c '^registerDrawingType({' src/core/drawings/registry.ts`), 20 locale
  packs (`src/locales/*.json`), 54 UI-kit components (`packages/vela-ui/src/components`).
- The gate was run on this branch: `npm run test` → 320 files / 4,025 tests passed;
  `npm run typecheck` → clean; `npm run lint` → clean (CSS baseline unchanged);
  `npx tsup` (the library build) → clean; `npm run build:vantage` → clean.
- The VANTAGE application was probed live on the sandbox stack: `/api/health`,
  `/api/market/{ticker,history,symbols,info,stream}`, `/api/paper/{account,order}`.

## Status vocabulary

| Status | Meaning |
| --- | --- |
| **Surfaced** | Implemented in the library and used by the running VANTAGE application. |
| **Preserved** | Implemented and tested in the library; the VANTAGE application does not expose it yet. |
| **Extended** | A VelaCharts capability that VANTAGE builds on with new behavior. |
| **Absent** | Not in this repository, or deliberately excluded. |

---

## 1. Core data and model

| Capability | Source / evidence | VANTAGE mapping | Status |
| --- | --- | --- | --- |
| Canonical bar store with retention | `src/data/BarStore.ts`, `test/bar-store-retention` | Backing store for every VANTAGE chart and for `captureVantageContext` bar snapshots | Surfaced |
| Closed-bar caching feed | `src/data/CachingDataFeed.ts`, `test/caching-data-feed` | Wraps the VANTAGE provider feed | Surfaced |
| Multi-provider registry, `name:SYMBOL` routing | `src/data/MultiProviderFeed.ts`, `ProviderRegistry.ts`, `symbol-base.ts`, `test/multi-provider-feed`, `test/multi-symbol-and-crossing-fill`, `test/vantage-market-provider` | The `vantage` provider is registered by name; the symbol grammar restricts the prefix to `[A-Za-z0-9_.]` | Extended |
| Series adapters and stable series ids | `src/data/series-adapters.ts`, `src/core/model` | Indicator and annotation series identity | Preserved |
| Timeframe model, including tick and variable-duration timeframes | `src/data/timeframe.ts`, `test/timeframe-to-ms` | The VANTAGE timeframe selector and the MTF ladder (`VANTAGE_MTF_TIMEFRAMES`) | Surfaced |
| Typed "data unavailable" error | `src/core/data-unavailable.ts`, `test/data-unavailable`, `test/workspace-data-unavailable` | Empty-chart state when the market server or network fails | Surfaced |
| Bar validation | `src/vantage/validation.ts`, `test/vantage-validation` | Guards the intelligence pipeline against malformed bars | Extended |
| Symbol groups and base-symbol matching | `src/data/symbol-groups.ts`, `test/symbol-groups`, `test/symbol-base` | Symbol search in the VANTAGE topbar | Surfaced |

## 2. Rendering

| Capability | Source / evidence | VANTAGE mapping | Status |
| --- | --- | --- | --- |
| Native renderer with WebGL2 backend and canvas2d fallback | `src/renderers/native/backend/{WebGL2Backend,Canvas2dBackend}.ts`, `test/native-gl-batch`, `test/native-canvas-device-grid` | Draws every VANTAGE chart cell and annotation layer | Surfaced |
| Layer stack and z-order | `src/renderers/native/layers.ts`, `test/layer-stacking`, `test/native-zorder` | Ordering of structure, liquidity, setup and ICT annotation layers under the bars | Surfaced |
| Candle level-of-detail cache, batch upload | `test/native-candle-lod`, `test/native-gl-batch` | Multi-cell performance | Surfaced |
| Animation and live-bar easing | `test/native-animator`, `test/native-live-bar-ease`, `test/native-anim-settle` | Live bar updates in every cell | Surfaced |
| Coordinate system, viewport clamping, hold view, free pan | `test/native-coordinate-system`, `test/native-clamp-viewport`, `test/native-hold-view`, `test/free-pan` | Pan/zoom in the terminal | Surfaced |
| Wheel anchoring, reframe, zoom without extra fetch | `test/native-wheel-anchor`, `test/native-reframe-zoom`, `test/native-zoom-out-no-fetch` | Pan/zoom in the terminal | Surfaced |
| Price scale modes, manual scale, persistence, price-only scale, overlay scale | `test/native-pane-scale-modes`, `test/native-manual-scale`, `test/native-price-scale-persistence`, `test/scale-price-only`, `test/force-overlay-scale` | Per-cell price scale | Surfaced |
| Autoscale margins, candle snapping, right-margin preset | `test/autoscale-margins`, `test/candle-snap-y`, `test/native-preset-right-margin` | Chart framing | Surfaced |
| Panes: create, resize, collapse, maximize, heights | `src/core/PanesControl.ts`, `test/pane-management`, `test/native-pane-*` | Study panes for any indicator a user adds | Preserved |
| Legend: rows, stacking, callouts, plot bounds | `test/legend-stacking`, `test/legend-callouts`, `test/legend-plot-bounds` | Legend above each cell | Surfaced |
| Price axis ticks, separators, chrome seams | `test/price-axis-ticks`, `test/chrome-separators`, `test/workspace-chrome-seams` | Axis rendering | Surfaced |
| Countdown clock and server-time correction | `test/countdown-clock`, `test/chrome-countdown-server-time`, `src/core/util/wall-clock.ts` | Bottom bar clock | Surfaced |
| Watermark and attribution mark | `src/widget/watermark.ts`, `test/watermark-price-pane`, `test/attribution-mark` | Symbol watermark per cell; attribution stays on | Surfaced |
| Price chip and chip colour | `test/price-chip-color` | Last-price chip | Surfaced |
| Close styles and candle visibility | `test/native-close-styles`, `test/close-styles-chrome`, `test/native-candle-stick-visibility` | Candle rendering | Surfaced |
| Volume layers | `src/core/native-indicators/volume`, `test/native-volume-layers` | Volume study | Preserved |
| Visible-range volume profile (VPVR) | `src/core/native-indicators/vpvr`, `test/vpvr-profile` | Volume profile study | Preserved |
| Heatmap subsystem (grid, frame, 2d/GL painters, palettes, overlay) | `src/heatmap/`, `test/heatmap`, `test/heatmap-painters` | Not used by the VANTAGE shell | Preserved |
| Screenshot capture | `src/workspace/screenshot.ts`, `test/native-screenshot`, `test/workspace-screenshot` | Not exposed in the VANTAGE shell | Preserved |
| Theme, tokens, palette, colour picker | `src/core/theme.ts`, `tokens.ts`, `palette.ts`, `test/native-theme-candles`, `test/native-theme-surface`, `test/tokens`, `test/color-literals` | Dark/light theme button in the VANTAGE topbar | Surfaced |
| Memory and lifecycle discipline | `test/chart-memory-leaks`, `test/native-perf-memory`, `test/suspend-resume-lifecycle`, `test/workspace-destroy-flush` | Cell create/destroy on layout change | Surfaced |

## 3. Chart types and price styles

| Capability | Source / evidence | VANTAGE mapping | Status |
| --- | --- | --- | --- |
| Chart-type registry and applicability rules | `src/chart-types/{registry,applicability,builtins}.ts`, `test/chart-type-registry`, `test/price-style-applicability` | Style dropdown inside the workspace | Preserved |
| Built-in Heikin Ashi bar transform | `src/core/price-styles/heikin-ashi.ts`, `test/heikin-ashi` | Available; not surfaced in the VANTAGE topbar | Preserved |
| Price-style change event and per-series display | `test/price-style-change-event`, `test/series-display` | — | Preserved |
| Bar-transform port for plugin types | `src/core/price-styles/BarTransform.ts` | Plugin SDK entry point | Preserved |

## 4. Indicators and scripting

| Capability | Source / evidence | VANTAGE mapping | Status |
| --- | --- | --- | --- |
| 93 classic study specs (averages, bands, oscillators, trend, volatility, volume, overlays, correlation) | `src/core/native-indicators/classics/`, `test/classic-indicators` | Computed inside `analyzeVantageTechnical` (EMA, RSI, MACD, Bollinger, volume) rather than through the indicator pipeline | Extended |
| Native indicator pipeline: legend, panes, settings, persistence, price tags | `src/core/native-indicators/NativeIndicator.ts`, `test/indicator-settings-opener`, `test/indicator-price-tags`, `test/indicator-templates-menu` | Not surfaced by the VANTAGE shell | Preserved |
| Indicator presets and templates | `src/core/indicator-presets.ts`, `test/indicator-presets`, `test/workspace-indicator-presets` | — | Preserved |
| Compare overlay | `src/core/native-indicators/compare/`, `test/compare-symbol` | — | Preserved |
| Scripting engine port, no engine bundled | `src/core/ports/ScriptingEngine.ts`, `src/core/script-run.ts`, `test/orchestrator`, `test/suspend-resume-lifecycle`, `test/rerun-keeps-fill-colors` | No scripting engine is wired into VANTAGE | Absent by design |
| Indicator handle and read-only context snapshots | `src/core/IndicatorHandle.ts`, `src/core/engine/inspect.ts` | — | Preserved |

## 5. Drawing tools

| Capability | Source / evidence | VANTAGE mapping | Status |
| --- | --- | --- | --- |
| 79 built-in drawing types across 11 registry groups | `src/core/drawings/types/`, `src/core/drawings/registry.ts` | Armed from the VANTAGE tool row (`trendline`, `hline`, `ray`, `fib-retracement`, `box`, `ellipse`, `freehand`, `text-label`) | Surfaced |
| Seven-group toolbar model built from the registry | `src/core/drawings/toolbar.ts`, `test/drawings-toolbar-actions` | The VANTAGE tool row replaces it (`drawingToolbar: false`) | Extended |
| Undo/redo history | `src/core/drawings/DrawingHistory.ts`, `test/drawings-history`, `test/drawings-keys` | Clear-all button resets drawings and annotation layers | Surfaced |
| Store, groups, persistence | `src/core/drawings/DrawingStore.ts`, `test/drawings-groups-persist`, `test/drawings-symbol-change` | Drawings persist with the workspace state | Surfaced |
| Interaction: placement, handles, hittest, magnifier | `test/drawings-interaction`, `test/drawings-box-handles`, `test/drawings-magnifier`, `test/drawings-placement-strength` | Drawing on the chart | Surfaced |
| Style templates, effective colour, level palette, units | `test/drawings-style-templates`, `test/drawings-effective-color`, `test/level-palette`, `test/drawings-units` | — | Preserved |
| Timeframe visibility rules | `test/drawings-timeframe-visibility` | — | Preserved |
| Measure, position tool, date-price range | `test/drawings-measure*`, `test/drawings-position-trade`, `test/drawings-measure-overlay` | — | Preserved |
| Fibonacci, Gann, harmonic, Elliott, pitchfork, shape, stamp, price-action families | `test/drawings-fib*`, `test/drawings-gann*`, `test/drawings-harmonics`, `test/drawings-mach`, `test/drawings-pitchfork-variants`, `test/drawings-shapes*`, `test/drawings-stamps`, `test/drawings-price-action` | — | Preserved |
| Custom-renderer and plugin drawing types | `test/drawings-custom-renderer`, `test/drawings-custom` | — | Preserved |
| Drawing series service (data-backed drawings) | `src/core/engine/DrawingSeriesService.ts`, `test/drawing-series-service` | — | Preserved |
| Programmatic apply/remove with ownership | `src/vantage/drawings.ts`, `test/vantage-analysis` | `VantageDrawingController` and `VantageAnnotationController` | Extended |

## 6. Workspace

| Capability | Source / evidence | VANTAGE mapping | Status |
| --- | --- | --- | --- |
| Layout grid: `1`, `2h`, `2v`, `4`, `6`, `8` | `src/workspace/layouts.ts`, `test/layout-mode`, `test/keyboard-layouts` | Layout selector in the VANTAGE topbar; default `4` (2×2) | Surfaced |
| Chart cells, splitters, maximize siblings, full screen | `src/workspace/ChartCell.ts`, `splitters.ts`, `test/workspace-maximize-siblings`, `test/workspace-fullscreen` | Multi-cell terminal | Surfaced |
| Sync groups: viewport, crosshair, timeframe | `src/workspace/sync.ts`, `test/workspace-drawings-sync`, `test/workspace-style-sync` | `sync: { viewport, crosshair, timeframe }` | Surfaced |
| Workspace persistence | `src/workspace/persist.ts`, `src/state/document.ts`, `test/workspace-persist`, `test/state-persistence` | Workspace `persist: true` plus the shell's own `vantage-workspace-state` key and Save button | Extended |
| Per-cell market, timeframe, timezone, style persistence | `test/chart-cell-persistence`, `test/chart-cell-timezone` | Timeframe selector follows the active cell | Surfaced |
| Workspace-level replay | `src/workspace/WorkspaceReplay.ts`, `test/workspace-replay` | Not exposed in the VANTAGE shell | Preserved |
| Panel dock and dock strips | `src/widget/panel-dock.ts`, `test/workspace-dock-strip`, `test/side-panel-dock` | Panel toggles reachable through the workspace chrome | Surfaced |
| Reset-view key, timeframe shortcuts, drawing-tool prefs | `test/workspace-reset-view-key`, `test/workspace-timeframe-shortcuts`, `test/workspace-drawing-tools-prefs` | Keyboard UX inside the terminal | Surfaced |
| Sidebar composition (object tree, data window) | `src/widget/sidebar-composition.ts`, `test/workspace-sidebar` | Off by default; VANTAGE does not enable it | Preserved |

## 7. Widget shell

| Capability | Source / evidence | VANTAGE mapping | Status |
| --- | --- | --- | --- |
| Topbar composition and action overrides | `src/widget/topbar.ts`, `topbar-composition.ts`, `test/topbar-composition` | Replaced by the VANTAGE topbar (`topbar: { left: [], right: [] }`) | Extended |
| Symbol picker and ranking, symbol icons | `src/widget/symbol-picker.ts`, `symbol-icon.ts`, `test/symbol-picker-ranking` | Free-text symbol input in the VANTAGE topbar | Preserved |
| Timeframe quick switch and drawer | `src/widget/timeframe-quick.ts`, `timeframe-drawer.ts` | Timeframe select in the VANTAGE topbar | Preserved |
| Timezone drawer, session shading, market status | `src/widget/timezone-drawer.ts`, `session-shading.ts`, `market-status.ts`, `test/session-shading`, `test/market-status` | Available in the workspace chrome | Preserved |
| Bottom bar: range presets, clock, timezone | `src/widget/bottombar.ts`, `test/bottombar-session`, `test/all-hours-session` | Workspace bottom bar stays on | Surfaced |
| Status line model and fit | `src/widget/statusline.ts`, `test/statusline-model`, `test/statusline-fit` | On | Surfaced |
| Object tree and context menu | `src/widget/object-tree.ts`, `context-menu.ts`, `test/object-tree-model`, `test/context-menu-model` | — | Preserved |
| Mobile bar and mobile placement | `src/widget/mobile-bar.ts`, `test/widget-mobile-bar`, `test/widget-mobile-placement` | Responsive terminal | Surfaced |
| Keyboard shortcuts, keymap manager, shortcuts help | `src/ui/keymap.ts`, `src/widget/shortcuts-help.ts`, `test/tool-shortcuts`, `test/ui-keymap` | Available in the terminal | Surfaced |
| Toasts, glide, drawers | `src/widget/toast.ts`, `glide.ts`, `test/ui-toast`, `test/drawer-gestures` | — | Preserved |
| Compare picker, indicator picker, drawings drawer, price-scale drawer | `src/widget/compare-picker.ts`, `indicator-picker.ts`, `drawings-drawer.ts`, `price-scale-drawer.ts` | — | Preserved |
| Trade markers and alerts bell | `src/widget/*`, `test/trade-markers`, `src/core/MarksControl.ts` | Paper fills are not yet pushed to the chart as marks | Preserved |

## 8. Data providers and live feeds

| Capability | Source / evidence | VANTAGE mapping | Status |
| --- | --- | --- | --- |
| Binance provider (spot, USDⓈ-M perpetuals, TradFi perpetuals) | `src/data/providers/binance/`, `test/binance-provider` | The market server reads the same public Binance endpoints | Preserved |
| Coinbase provider | `src/data/providers/coinbase/`, `test/coinbase-provider`, `test/coinbase-request-gate` | — | Preserved |
| Hyperliquid provider | `src/data/providers/hyperliquid/`, `test/hyperliquid-provider` | — | Preserved |
| Request rate gating | `test/rate-gate`, `test/coinbase-request-gate` | Backend request pacing | Surfaced |
| Provider bar ordering guarantees | `test/provider-bar-order` | — | Preserved |
| Provider registry API (`chart.data.registerProvider`) | `src/core/DataControl.ts` | `providers: { vantage: () => new VantageBackendProvider() }` | Extended |

## 9. Replay and live data

| Capability | Source / evidence | VANTAGE mapping | Status |
| --- | --- | --- | --- |
| Replay control with history limit | `src/core/ReplayControl.ts`, `src/core/replayTicks.ts`, `test/replay`, `test/replay-history-limit` | The Strategy Tester tab says replay is available; the VANTAGE shell exposes no replay control | Preserved |
| Live tick handling, late final candle, ticks | `test/native-ticks`, `test/late-final-candle`, `test/tick-foundation` | Live bars in every cell over the backend SSE stream | Surfaced |
| Replay status line and watermark state | `test/statusline-replay`, `test/watermark-replay` | — | Preserved |

## 10. Persistence and state document

| Capability | Source / evidence | VANTAGE mapping | Status |
| --- | --- | --- | --- |
| Versioned workspace state document, `applyState`/`getState` | `src/state/document.ts`, `test/state-persistence` | `VantageWorkspaceManager` saves and restores the grid | Surfaced |
| Layout persistence and restore | `test/workspace-persist`, `test/layout-mode` | Save button and automatic restore | Surfaced |

## 11. Internationalization and formatting

| Capability | Source / evidence | VANTAGE mapping | Status |
| --- | --- | --- | --- |
| 20 locale packs, right-to-left support | `src/locales/*.json`, `test/locale-packs`, `test/locale-packs-right-to-left`, `test/right-to-left-page` | Chart chrome follows the locale; the VANTAGE shell's own copy is English | Preserved |
| Message catalog and extraction check | `src/core/i18n/`, `scripts/i18n-extract.mjs`, `test/i18n-catalog`, `test/i18n-messages`, `test/every-label-translates` | — | Preserved |
| Number, price and time formatting | `src/core/format/`, `test/i18n-formatting`, `test/coarse-bar-dates`, `test/date-calendar` | Price formatting in the analyst panel and tables | Surfaced |

## 12. UI kit (`@luxalgo/vela-ui`)

| Capability | Source / evidence | VANTAGE mapping | Status |
| --- | --- | --- | --- |
| 54 components (cards, tables, dialogs, drawers, menus, inputs, charts, toast, treemap, sparkline) | `packages/vela-ui/src/components/`, `test/ui-*` | The VANTAGE shell writes its own panels and tables rather than using the kit | Preserved |
| Design tokens and typed theme config | `packages/vela-ui/src/`, `test/ui-theme`, `test/ui-primitives` | Theme button switches the chart theme; shell CSS is separate (`frontend/vantage.css`) | Extended |
| Overlay chrome placement rules (host, floating layers) | `test/ui-placement`, `test/floating-layer-host` | — | Preserved |
| Keymap manager | `src/ui/keymap.ts`, `test/ui-keymap` | — | Preserved |

## 13. Plugin SDK and extension points

| Capability | Source / evidence | VANTAGE mapping | Status |
| --- | --- | --- | --- |
| `registerChartType`, `registerRendererLayer`, `defineDrawing`, native indicators, widget actions, shell and renderer defaults, side panels, heatmaps, icons | `src/plugin.ts`, `docs/contributing/plugin-sdk.md`, `test/orchestrator`, `test/shell-defaults`, `test/renderer-defaults` | VANTAGE modules are consumers of the same public API, not forks of internals | Preserved |
| Agent skills and `llms.txt` index | `skills/*/SKILL.md`, `packages/vela-ui/skills/`, `llms.txt`, `test/skills` | — | Preserved |

---

## 14. VANTAGE intelligence layer (library)

All modules live under `src/vantage/` and are exported from the `@luxalgo/vela/vantage` subpath.

| Capability | Source / evidence | Where VANTAGE uses it | Status |
| --- | --- | --- | --- |
| Defensive chart-context capture | `src/vantage/context.ts`, `test/vantage-context` | Analyst panel input | Extended |
| Deterministic trend/level analysis, ATR, support/resistance, limitations | `src/vantage/analysis.ts`, `test/vantage-analysis` | Analyst panel header, ATR metric, limitations block, level preview tool | Extended |
| EMA 20/50, RSI 14, MACD, Bollinger Bands, volume ratio, structure summary | `src/vantage/technical.ts`, `test/vantage-technical` | RSI metric in the analyst panel | Extended |
| OHLC validation | `src/vantage/validation.ts`, `test/vantage-validation` | Guards the pipeline | Extended |
| Smart-money structure: swings, BOS/CHOCH, order blocks, fair value gaps, liquidity pools, sweeps, dealing range | `src/vantage/structure.ts`, `test/vantage-structure` | Structure metric, event list, Structure/Liquidity layers | Extended |
| ICT levels: previous day/week extremes, day open, opening gap, optimal trade entry | `src/vantage/ict.ts`, `test/vantage-ict` | ICT levels table and ICT layer | Extended |
| DST-aware session ranges and kill zones | `src/vantage/ict.ts`, `test/vantage-ict` | Session line under the ICT table | Extended |
| Multi-timeframe aggregation and weighted bias over nine timeframes | `src/vantage/multitimeframe.ts`, `test/vantage-structure` | Bias headline and MTF table | Extended |
| Trade setup generation with targets, reward-to-risk and position size | `src/vantage/setup.ts`, `test/vantage-setup` | Trade setup block and Setup layer | Extended |
| Position size and risk/reward calculators | `src/vantage/risk.ts`, `test/vantage-risk` | Setup sizing row | Extended |
| Annotation plans and owned drawing controllers | `src/vantage/drawings.ts`, `test/vantage-analysis` | Layer toggles and the level-preview tool | Extended |

## 15. VANTAGE application (`frontend/`, `backend/`)

| Capability | Source | Status |
| --- | --- | --- |
| Application shell: brand topbar, symbol input, timeframe select, layout select, AI toggle, Save, Theme | `frontend/vantage.ts` | Surfaced |
| Tool row arming nine drawing tools, clear-all, level preview | `frontend/vantage.ts` | Surfaced |
| 2×2 Vela workspace with synced cells and persistence | `frontend/modules/workspace-manager.ts` | Surfaced |
| Market provider adapter with 45m/3h aggregation from a base interval | `frontend/modules/market-provider.ts`, `test/vantage-market-provider` | Surfaced |
| Multi-timeframe frame loader | `frontend/modules/market-data.ts` | Surfaced |
| AI Analyst panel: bias, metrics, layer toggles, setup, MTF table, structure events, ICT levels, limitations | `frontend/modules/ai-analyst.ts` | Surfaced |
| Chart annotation layers for structure, liquidity, setup and ICT | `frontend/modules/annotations.ts` | Surfaced |
| Live watchlist and market scanner data access | `frontend/modules/trading-intelligence.ts`, `test/vantage-trading-intelligence` | Surfaced |
| Intelligence panel tabs: AI Analyst, Watchlist, Alerts, Journal | `frontend/vantage.ts` | Surfaced (Alerts is an explicit empty state; Journal reads the paper account) |
| Bottom tabs: Positions, Orders, Trade History, Account, Strategy Tester, Market Scanner, Economic Calendar, News, Trade Journal | `frontend/vantage.ts` | Surfaced (Calendar and News are explicit "requires a provider" states) |
| Paper buy/sell at live last price with balance guard | `backend/market-server.mjs` (`/api/paper/order`) | Surfaced |
| Market API: health, history, ticker, symbols, info, SSE stream | `backend/market-server.mjs` | Surfaced |
| Single-command launcher for frontend + backend | `backend/run-vantage.mjs`, `npm run vantage` | Surfaced |

## 16. Absent by design

| Capability | Why it is absent |
| --- | --- |
| Authentication, user database, multi-tenant persistence | The repository is a client library plus a stateless market proxy; there is no application backend or identity store. |
| AI model provider and orchestration | No model provider contract or credentials exist. The analyst is deterministic local math. |
| News and economic calendar feeds | No provider contract, no keys, no attribution model. The tabs say so instead of inventing events. |
| MT5 terminal bridge | A browser chart library has no terminal process bridge. |
| Live order execution, broker credentials, autonomous trading | Intentionally excluded; paper orders are in-memory and reset with the server. |
| Strategy definition and backtest execution | The chart has replay and an indicator engine, but no strategy schema, fill model or commission model. |
| Alert rules and notifications | The Alerts tab is an explicit empty state; no rule engine is implemented. |
| Open paper positions | `/api/paper/account` returns an empty `positions` list; the Positions tab says so. |

---

## Gap register

Capabilities that exist but are not yet reachable from the VANTAGE application, or that the
audit could not confirm. Each is a candidate for the next iteration, not a defect in what
ships today.

| Gap | Consequence | Where it lives |
| --- | --- | --- |
| Indicator picker, presets and templates are not in the VANTAGE shell | Users cannot add studies from the terminal UI, even though the library supports 93 studies and the workspace has the picker. | `src/widget/indicator-picker.ts` |
| Replay is not exposed | The Strategy Tester tab mentions replay but there is no control. | `src/workspace/WorkspaceReplay.ts` |
| Heatmap, compare overlay, volume profile and screenshot are not surfaced | Library-only features in the VANTAGE app. | `src/heatmap/`, `src/workspace/screenshot.ts` |
| Object tree, data window and sidebar are off | The workspace runs without its sidebar; VANTAGE offers no object tree. | `src/widget/sidebar-composition.ts` |
| Paper fills are not marked on the chart | Fills appear in the Orders table only; `MarksControl` could place them. | `src/core/MarksControl.ts` |
| Paper positions are not modeled | The Positions tab is an empty state. | `backend/market-server.mjs` |
| No automated browser test suite for the VANTAGE shell | The terminal is verified by scripted preview probes, not by a committed e2e suite. | `test/` |
| A rejected symbol still feeds the analyst | A cell showing "No registered provider serves …" (for example `BTCUSD`, which the provider's symbol list does not contain) still gets a bias and MTF table, because `loadFrames` asks the market API directly instead of using the chart's own series. The panel and the chart then disagree. | `frontend/modules/ai-analyst.ts`, `frontend/modules/market-data.ts` |
| Live provider behaviour depends on outbound network access | Binance public endpoints must be reachable; nothing is fabricated when they are not. | `backend/market-server.mjs` |
