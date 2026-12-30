import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseSymbol } from '../src/data/ProviderRegistry';
import { VantageBackendProvider } from '../frontend/modules/market-provider';

describe('VANTAGE market provider', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // A provider name is also the `name:SYMBOL` prefix, and the grammar only accepts
  // [A-Za-z0-9_.] there. A name it cannot parse resolves to no provider and every chart
  // loads zero bars without an error, so the registration name is pinned here.
  it('registers under a name the symbol grammar routes back to it', () => {
    const name = new VantageBackendProvider().info().name;

    expect(parseSymbol(`${name}:BTCUSDT`)).toMatchObject({ provider: name, ticker: 'BTCUSDT' });
  });

  it('asks the market server for the newest bars of the requested interval', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      bars: [
        { time: 1_000, open: 1, high: 2, low: 0.5, close: 1.5, volume: 10 },
        { time: 2_000, open: 1.5, high: 3, low: 1, close: 2.5, volume: 12 },
      ],
    }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const bars = await new VantageBackendProvider().getBars('BTCUSDT', '60', { limit: 2 });

    expect(bars).toHaveLength(2);
    expect(bars[1]?.close).toBe(2.5);
    expect(fetchMock).toHaveBeenCalledWith('/api/market/history?symbol=BTCUSDT&interval=60&limit=2');
  });
});
