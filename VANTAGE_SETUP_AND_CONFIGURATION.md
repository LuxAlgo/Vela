# VANTAGE setup and configuration

## Local chart analysis

Install dependencies and run the package scripts:

```bash
npm install
npm run playground
```

Open `http://localhost:5190`. The workspace playground uses live Binance public data for chart
candles. Network availability or provider errors can limit live analysis.

## Run the VANTAGE terminal

```bash
npm run vantage
```

This starts the terminal on `http://localhost:5190` and the market-data backend on
`http://127.0.0.1:5191` in one window. The Vite dev server proxies `/api` to the backend, so the
browser uses a single origin.

Environment overrides:

| Variable | Default | Meaning |
| --- | --- | --- |
| `VANTAGE_WEB_PORT` | `5190` | Vite dev port for the terminal |
| `VANTAGE_API_TARGET` | `http://127.0.0.1:5191` | Where `/api` is proxied |
| `VANTAGE_BACKEND_PORT` | `5191` | Market server port |
| `VANTAGE_BACKEND_HOST` | `127.0.0.1` | Market server bind address |

Run the backend alone with `npm run vantage:backend`.

## Build the standalone terminal

```bash
npm run build:vantage
```

If the library build (`npm run build`) stops with `ERR_WORKER_OUT_OF_MEMORY` during the
declaration step on a small machine, raise the worker heap:

```bash
NODE_OPTIONS=--max-old-space-size=6144 npm run build
```

## In the Base44 preview

The environment's Compose stack serves the terminal on port 3000: one `web` service runs the
Vite dev server and the market server in the same container (the backend binds `127.0.0.1`,
so it must share the network namespace), with the source bind-mounted and polling watchers
enabled. Setup lives in the environment repository, not in this one.

## VANTAGE API

Import VANTAGE behavior from `@luxalgo/vela/vantage` in a package consumer. See
`docs/user/vantage.md` for examples and `VANTAGE_API_DOCUMENTATION.md` for the full surface.

## External credentials

No credentials are required for deterministic analysis or the public Binance, Coinbase and
Hyperliquid chart providers. API keys for future AI, news, economic-calendar, authentication or
broker integrations must remain in environment variables or a secret manager and must not enter
repository source or browser bundles.
