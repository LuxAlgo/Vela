import type { OHLCV } from '../../src/core/model/ohlcv';
import { VantageBackendProvider } from './market-provider';

const provider = new VantageBackendProvider();

/** Bars for one timeframe, or an empty list when the provider cannot answer. */
export async function loadFrame(symbol: string, timeframe: string, limit = 300): Promise<OHLCV[]> {
  try {
    return await provider.getBars(symbol, timeframe, { limit });
  } catch {
    return [];
  }
}

/** Bars for several timeframes at once, in the order asked for. */
export async function loadFrames(symbol: string, timeframes: readonly string[], limit = 300): Promise<Array<{ timeframe: string; bars: OHLCV[] }>> {
  return Promise.all(timeframes.map(async (timeframe) => ({
    timeframe,
    bars: await loadFrame(symbol, timeframe, limit),
  })));
}
