import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchWatchlistTickers } from '../frontend/modules/trading-intelligence';

describe('VANTAGE trading intelligence', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('keeps only successful live ticker responses', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes('BTCUSDT')) {
        return new Response(JSON.stringify({
          symbol: 'BTCUSDT',
          price: 50000,
          bid: 49999,
          ask: 50001,
          change: 100,
          changePercent: 0.2,
          volume: 1000,
          high: 51000,
          low: 49000,
          updatedAt: 123,
        }), { status: 200 });
      }
      return new Response('', { status: 502 });
    }));

    const tickers = await fetchWatchlistTickers(['BTCUSDT', 'ETHUSDT']);

    expect(tickers).toHaveLength(1);
    expect(tickers[0]?.symbol).toBe('BTCUSDT');
    expect(tickers[0]?.price).toBe(50000);
  });
});
