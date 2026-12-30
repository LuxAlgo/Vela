# VANTAGE architecture documentation

VANTAGE is an application built on the Vela charting library in this same repository. It adds
a deterministic intelligence layer (`src/vantage/`), a terminal (`frontend/`) and a stateless
market proxy (`backend/`) without forking any library internals. The full capability map is in
`VANTAGE_FEATURE_INVENTORY.md`.

## Layers

| Layer | Location | Depends on | Ships to consumers |
| --- | --- | --- | --- |
| Vela core | `src/core`, `src/data`, `src/renderers`, `src/chart-types` | Ports only | `@luxalgo/vela` |
| Workspace shell | `src/workspace`, `src/widget`, `src/ui` | Core | `@luxalgo/vela/workspace` |
| Plugin SDK | `src/plugin.ts` | Core + workspace registries | `@luxalgo/vela/plugin` |
| Intelligence | `src/vantage/` | Core model types only | `@luxalgo/vela/vantage` |
| Terminal | `frontend/` | Workspace + intelligence + `DataProvider` port | Not published |
| Market proxy | `backend/market-server.mjs` | Node `http`, Binance public REST, in-memory ledger | Not published |

The intelligence layer imports only core model types and the `Vela` type: no DOM, no `window`,
no network, no storage. That is what lets it ship in the published package and run in a
worker-safe context.

## Data flow

1. `captureVantageContext` reads public chart APIs and copies the bars.
2. `validateVantageBars` checks OHLC integrity.
3. `analyzeVantageContext` calculates descriptive trend, technical values and limitations.
4. `analyzeVantageStructure`, `analyzeVantageIctLevels`, `analyzeVantageSessions`,
   `analyzeVantageBias` and `buildVantageSetup` derive structure, ICT levels, session ranges,
   a multi-timeframe bias and one trade setup.
5. `buildSupportResistancePlan` / `VantageAnnotationController` produce drawing plans.
6. `VantageDrawingController` and `VantageAnnotationController` apply or remove drawings only
   on the user's explicit action, and remove only what they created.

## Terminal composition

- `frontend/vantage.ts` owns the shell: brand topbar, tool row, 2×2 workspace, intelligence
  panel, bottom panel, and the event wiring that keeps the analyst in step with the active
  cell.
- `frontend/modules/workspace-manager.ts` builds the `VelaWorkspace` (layout `4`, live,
  persisted, viewport/crosshair/timeframe sync, own topbar, no workspace drawing toolbar) and
  saves the grid state under `vantage-workspace-state`.
- `frontend/modules/market-provider.ts` adapts `/api/market/*` to the `DataProvider` port,
  including 45m and 3h aggregation from a base interval.
- `frontend/modules/market-data.ts` loads the nine frames the bias needs.
- `frontend/modules/ai-analyst.ts` renders the analyst panel from the intelligence layer.
- `frontend/modules/annotations.ts` reconciles layer toggles with chart drawings.
- `frontend/modules/trading-intelligence.ts` fetches watchlist and scanner tickers.

## Market proxy

`backend/market-server.mjs` is a read-through proxy plus an in-memory paper ledger. It binds
`127.0.0.1` by default (configurable with `VANTAGE_BACKEND_HOST`) on `VANTAGE_BACKEND_PORT`
(default 5191), and exposes:

| Route | Purpose |
| --- | --- |
| `GET /api/health` | Status, provider name, paper-trading flag |
| `GET /api/market/history` | Binance klines |
| `GET /api/market/ticker` | 24-hour ticker |
| `GET /api/market/symbols` | Symbol list |
| `GET /api/market/info` | Symbol facts |
| `GET /api/market/stream` | Server-sent events of the live bar |
| `GET /api/paper/account` | In-memory balance, orders, positions |
| `POST /api/paper/order` | Market-price paper fill, balance-guarded |

The Vite dev server proxies `/api` to it, so the browser has one origin.

## Safety boundary

Risk calculations do not submit orders. Live order execution, credential storage, broker
account access and autonomous trading require a separate, explicitly authorized application
layer that is outside this repository. Paper fills live in server memory and disappear on
restart.
