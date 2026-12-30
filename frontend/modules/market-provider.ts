import type { OHLCV } from '../../src/core/model/ohlcv';
import type { DataProvider, ProviderInfo, SymbolDescriptor } from '../../src/core/ports/DataProvider';
import type { BarRange, SymbolInfo } from '../../src/core/ports/MarketDataFeed';

function normalizeTimeframe(timeframe: string): string {
  const aliases: Record<string, string> = {
    '1m': '1', '3m': '3', '5m': '5', '15m': '15', '30m': '30', '45m': '45',
    '1h': '60', '2h': '120', '3h': '180', '4h': '240', '6h': '360', '8h': '480',
    '12h': '720', '1d': 'D', '1w': 'W', '1M': 'M',
  };
  return aliases[timeframe] ?? timeframe;
}

function aggregateBars(bars: OHLCV[], bucketMs: number): OHLCV[] {
  const buckets = new Map<number, OHLCV>();
  for (const bar of bars) {
    const time = Math.floor(bar.time / bucketMs) * bucketMs;
    const current = buckets.get(time);
    if (!current) {
      buckets.set(time, { ...bar, time });
    } else {
      current.high = Math.max(current.high, bar.high);
      current.low = Math.min(current.low, bar.low);
      current.close = bar.close;
      current.volume = (current.volume ?? 0) + (bar.volume ?? 0);
    }
  }
  return [...buckets.values()].sort((a, b) => a.time - b.time);
}

export class VantageBackendProvider implements DataProvider {
  private symbolList: Promise<SymbolDescriptor[]> | null = null;

  info(): ProviderInfo {
    return {
      // The provider name is also the `name:SYMBOL` prefix, and the symbol grammar only
      // accepts [A-Za-z0-9_.] there — a hyphenated name silently resolves to no provider
      // and the chart loads zero bars.
      name: 'vantage',
      displayName: 'Binance',
      requiresApiKey: false,
      supportedTimeframes: ['1', '3', '5', '15', '30', '45', '60', '120', '180', '240', '360', '480', '720', 'D', 'W', 'M'],
      capabilities: { enumerate: true, stream: true, symbolInfo: true },
    };
  }

  async getBars(ticker: string, timeframe: string, range: BarRange): Promise<OHLCV[]> {
    const normalized = normalizeTimeframe(timeframe);
    const aggregate = normalized === '45'
      ? { target: 45, source: '15' }
      : normalized === '180'
        ? { target: 180, source: '60' }
        : null;
    const interval = aggregate?.source ?? normalized;
    const limit = aggregate
      ? Math.min(1000, (range.limit ?? 500) * (aggregate.target / Number(interval)) + 10)
      : (range.limit ?? 500);
    const response = await fetch(`/api/market/history?symbol=${encodeURIComponent(ticker)}&interval=${encodeURIComponent(interval)}&limit=${Math.ceil(limit)}`);
    if (!response.ok) throw new Error(`Market data unavailable (${response.status})`);
    const payload = await response.json();
    let bars = payload.bars as OHLCV[];
    if (aggregate) bars = aggregateBars(bars, aggregate.target * 60_000);
    return range.limit ? bars.slice(-range.limit) : bars;
  }

  subscribe(ticker: string, timeframe: string, onBar: (bar: OHLCV) => void): () => void {
    const normalized = normalizeTimeframe(timeframe);
    const aggregate = normalized === '45'
      ? { target: 45, source: '15' }
      : normalized === '180'
        ? { target: 180, source: '60' }
        : null;
    const interval = aggregate?.source ?? normalized;
    const source = new EventSource(`/api/market/stream?symbol=${encodeURIComponent(ticker)}&interval=${encodeURIComponent(interval)}`);
    let bucket: OHLCV | null = null;

    source.addEventListener('bar', (event) => {
      const bar = JSON.parse((event as MessageEvent).data) as OHLCV;
      if (!aggregate) {
        onBar(bar);
        return;
      }
      const bucketTime = Math.floor(bar.time / (aggregate.target * 60_000)) * aggregate.target * 60_000;
      if (!bucket || bucket.time !== bucketTime) {
        bucket = { time: bucketTime, open: bar.open, high: bar.high, low: bar.low, close: bar.close, volume: bar.volume ?? 0 };
      } else {
        bucket.high = Math.max(bucket.high, bar.high);
        bucket.low = Math.min(bucket.low, bar.low);
        bucket.close = bar.close;
        bucket.volume = (bucket.volume ?? 0) + (bar.volume ?? 0);
      }
      onBar({ ...bucket });
    });
    return () => source.close();
  }

  async listSymbols(): Promise<SymbolDescriptor[]> {
    this.symbolList ??= fetch('/api/market/symbols').then(async (response) => {
      if (!response.ok) throw new Error('Symbol list unavailable');
      return (await response.json()).symbols as SymbolDescriptor[];
    });
    return this.symbolList;
  }

  async getSymbolInfo(ticker: string): Promise<SymbolInfo | undefined> {
    const response = await fetch(`/api/market/info?symbol=${encodeURIComponent(ticker)}`);
    if (!response.ok) return undefined;
    return response.json();
  }
}
