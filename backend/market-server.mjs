import http from 'node:http';
import { URL } from 'node:url';

const port = Number(process.env.VANTAGE_BACKEND_PORT ?? 5191);
const host = process.env.VANTAGE_BACKEND_HOST ?? '127.0.0.1';
const spotBase = 'https://api.binance.com/api/v3';
const spotFallback = 'https://api.binance.us/api/v3';
// Public spot hosts differ by region: the global host rejects some locations, so the
// stream walks this list in order until one answers.
const streamBases = ['wss://stream.binance.com:9443/ws', 'wss://stream.binance.us:9443/ws'];
const TIMEFRAMES = new Map([
  ['1', '1m'], ['3', '3m'], ['5', '5m'], ['15', '15m'], ['30', '30m'],
  ['60', '1h'], ['120', '2h'], ['240', '4h'], ['360', '6h'], ['480', '8h'],
  ['720', '12h'], ['D', '1d'], ['W', '1w'], ['M', '1M'],
]);

const paper = {
  balance: 100000,
  orders: [],
  positions: [],
};

async function fetchJson(url, timeoutMs = 12_000) {
  const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`Market provider returned ${response.status}`);
  return response.json();
}

async function binanceJson(path, params) {
  const query = new URLSearchParams(params);
  for (const base of [spotBase, spotFallback]) {
    try {
      return await fetchJson(`${base}${path}?${query}`);
    } catch (error) {
      if (base === spotFallback) throw error;
    }
  }
  throw new Error('No reachable market provider');
}

function normalizeTimeframe(value) {
  const aliases = { '1m': '1', '3m': '3', '5m': '5', '15m': '15', '30m': '30',
    '45m': '45', '1h': '60', '2h': '120', '4h': '240', '1d': 'D', '1w': 'W', '1M': 'M' };
  return aliases[value] ?? value;
}

function json(response, status, body) {
  response.writeHead(status, {
    'content-type': 'application/json',
    'cache-control': 'no-store',
  });
  response.end(JSON.stringify(body));
}

async function handleApi(request, response, url) {
  if (url.pathname === '/api/health') {
    return json(response, 200, { status: 'ok', liveProvider: 'Binance', paperTrading: true });
  }

  if (url.pathname === '/api/market/history') {
    const symbol = (url.searchParams.get('symbol') ?? 'BTCUSDT').toUpperCase();
    const timeframe = normalizeTimeframe(url.searchParams.get('interval') ?? '60');
    const interval = TIMEFRAMES.get(timeframe);
    if (!interval) return json(response, 400, { error: `Unsupported timeframe: ${timeframe}` });
    const limit = Math.min(1000, Math.max(100, Number(url.searchParams.get('limit') ?? 500)));
    try {
      const rows = await binanceJson('/klines', { symbol, interval, limit: String(limit) });
      const bars = rows.map((row) => ({
        time: Number(row[0]),
        open: Number(row[1]),
        high: Number(row[2]),
        low: Number(row[3]),
        close: Number(row[4]),
        volume: Number(row[5]),
      })).filter((bar) => [bar.time, bar.open, bar.high, bar.low, bar.close].every(Number.isFinite));
      return json(response, 200, { symbol, timeframe, bars, source: 'Binance public market data' });
    } catch (error) {
      return json(response, 502, { error: error instanceof Error ? error.message : 'Market data unavailable' });
    }
  }

  if (url.pathname === '/api/market/ticker') {
    const symbol = (url.searchParams.get('symbol') ?? 'BTCUSDT').toUpperCase();
    try {
      const ticker = await binanceJson('/ticker/24hr', { symbol });
      return json(response, 200, {
        symbol,
        price: Number(ticker.lastPrice),
        bid: Number(ticker.bidPrice),
        ask: Number(ticker.askPrice),
        change: Number(ticker.priceChange),
        changePercent: Number(ticker.priceChangePercent),
        volume: Number(ticker.volume),
        high: Number(ticker.highPrice),
        low: Number(ticker.lowPrice),
        updatedAt: Date.now(),
      });
    } catch (error) {
      return json(response, 502, { error: error instanceof Error ? error.message : 'Ticker unavailable' });
    }
  }

  if (url.pathname === '/api/market/symbols') {
    try {
      const data = await binanceJson('/exchangeInfo', {});
      const symbols = (data.symbols ?? [])
        .filter((item) => item.status === 'TRADING' && item.quoteAsset === 'USDT')
        .slice(0, 500)
        .map((item) => ({
          ticker: item.symbol,
          description: `${item.baseAsset} / ${item.quoteAsset}`,
          type: 'crypto',
        }));
      return json(response, 200, { symbols });
    } catch (error) {
      return json(response, 502, { error: error instanceof Error ? error.message : 'Symbol list unavailable' });
    }
  }

  if (url.pathname === '/api/market/info') {
    const symbol = (url.searchParams.get('symbol') ?? 'BTCUSDT').toUpperCase();
    try {
      const data = await binanceJson('/exchangeInfo', { symbol });
      const item = data.symbols?.[0];
      if (!item) return json(response, 404, { error: 'Symbol not found' });
      const priceFilter = item.filters?.find((filter) => filter.filterType === 'PRICE_FILTER');
      return json(response, 200, {
        ticker: symbol,
        tickerid: `BINANCE:${symbol}`,
        prefix: 'BINANCE',
        description: `${item.baseAsset} / ${item.quoteAsset}`,
        type: 'crypto',
        timezone: 'Etc/UTC',
        session: '24x7',
        mintick: Number(priceFilter?.tickSize ?? '0.01'),
        volume: true,
        ohlc: true,
      });
    } catch (error) {
      return json(response, 502, { error: error instanceof Error ? error.message : 'Symbol info unavailable' });
    }
  }

  if (url.pathname === '/api/market/stream') {
    const symbol = (url.searchParams.get('symbol') ?? 'BTCUSDT').toLowerCase();
    const timeframe = normalizeTimeframe(url.searchParams.get('interval') ?? '60');
    const interval = TIMEFRAMES.get(timeframe);
    if (!interval) {
      json(response, 400, { error: `Unsupported timeframe: ${timeframe}` });
      return;
    }

    response.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-store',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    response.write(`event: ready\ndata: ${JSON.stringify({ symbol: symbol.toUpperCase(), timeframe })}\n\n`);

    const heartbeat = setInterval(() => response.write(': keep-alive\n\n'), 15_000);
    let closed = false;
    let socket = null;
    let attempt = 0;

    const connect = () => {
      const base = streamBases[attempt];
      if (!base) return;
      let received = false;
      const current = new WebSocket(`${base}/${symbol}@kline_${interval}`);
      socket = current;
      current.addEventListener('message', (event) => {
        received = true;
        try {
          const payload = JSON.parse(String(event.data));
          const kline = payload.k;
          if (!kline) return;
          const bar = {
            time: Number(kline.t),
            open: Number(kline.o),
            high: Number(kline.h),
            low: Number(kline.l),
            close: Number(kline.c),
            volume: Number(kline.v),
          };
          response.write(`event: bar\ndata: ${JSON.stringify(bar)}\n\n`);
        } catch {
          // Ignore malformed provider frames; never synthesize bars.
        }
      });
      current.addEventListener('close', () => {
        if (closed) return;
        // A host that never delivered a frame is unreachable from here, not finished:
        // move to the next public host before reporting a provider error.
        if (!received && attempt < streamBases.length - 1) {
          attempt += 1;
          connect();
          return;
        }
        response.write(`event: provider-error\ndata: ${JSON.stringify({ message: 'Live market stream unavailable' })}\n\n`);
      });
    };
    connect();

    request.on('close', () => {
      closed = true;
      clearInterval(heartbeat);
      socket?.close();
    });
    return;
  }

  if (url.pathname === '/api/paper/account') {
    return json(response, 200, paper);
  }

  if (url.pathname === '/api/paper/order' && request.method === 'POST') {
    let body = '';
    request.setEncoding('utf8');
    request.on('data', (chunk) => { body += chunk; });
    request.on('end', async () => {
      try {
        const order = JSON.parse(body);
        const symbol = String(order.symbol ?? '').toUpperCase();
        const side = order.side === 'sell' ? 'sell' : 'buy';
        const quantity = Number(order.quantity);
        if (!symbol || !Number.isFinite(quantity) || quantity <= 0) {
          json(response, 400, { error: 'Symbol and positive quantity are required' });
          return;
        }
        const ticker = await binanceJson('/ticker/24hr', { symbol });
        const price = Number(ticker.lastPrice);
        if (!Number.isFinite(price) || price <= 0) {
          json(response, 502, { error: 'Could not obtain a valid paper execution price' });
          return;
        }
        const total = price * quantity;
        if (side === 'buy' && total > paper.balance) {
          json(response, 400, { error: 'Insufficient paper balance' });
          return;
        }
        paper.balance += side === 'sell' ? total : -total;
        paper.orders.unshift({ id: crypto.randomUUID(), symbol, side, quantity, price, total, createdAt: Date.now(), status: 'filled' });
        paper.orders = paper.orders.slice(0, 500);
        json(response, 201, { order: paper.orders[0] });
      } catch (error) {
        json(response, 400, { error: error instanceof Error ? error.message : 'Invalid paper order' });
      }
    });
    return;
  }

  json(response, 404, { error: 'Not found' });
}

const server = http.createServer((request, response) => {
  const url = new URL(request.url ?? '/', `http://${request.headers.host ?? 'localhost'}`);
  if (url.pathname.startsWith('/api/')) {
    void handleApi(request, response, url);
    return;
  }
  json(response, 404, { error: 'API route not found' });
});

server.listen(port, host, () => {
  console.log(`[Vantage backend] http://${host}:${port}`);
});
