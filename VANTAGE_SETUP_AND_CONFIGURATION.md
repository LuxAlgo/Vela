# VANTAGE setup and configuration

## Local chart analysis

Install dependencies and run the package scripts:

```bash
npm install
npm run playground
```

Open `http://localhost:5190`. The workspace playground uses live Binance public data
for chart candles. Network availability or provider errors can limit live analysis.

## Run the VANTAGE application

```bash
npm run vantage
```

This starts the Vantage frontend on `http://localhost:5190` and the market-data backend
on `http://127.0.0.1:5191` in one browser window. The frontend proxies its market API
through the Vite server.

Build the standalone frontend with:

```bash
npm run build:vantage
```

## VANTAGE API

Import VANTAGE behavior from `@luxalgo/vela/vantage` in a package consumer.

## External credentials

No credentials are required for deterministic analysis or the public Binance, Coinbase
and Hyperliquid chart providers. API keys for future AI, news, economic-calendar,
authentication or broker integrations must remain in environment variables or a secret
manager and must not enter repository source or browser bundles.
