export const VANTAGE_WATCHLIST = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT'];

export interface VantageTicker {
  symbol: string;
  price: number;
  bid: number;
  ask: number;
  change: number;
  changePercent: number;
  volume: number;
  high: number;
  low: number;
  updatedAt: number;
}

export async function fetchWatchlistTickers(symbols = VANTAGE_WATCHLIST): Promise<VantageTicker[]> {
  const tickers = await Promise.all(symbols.map(async (symbol) => {
    const response = await fetch(`/api/market/ticker?symbol=${encodeURIComponent(symbol)}`);
    if (!response.ok) return null;
    return response.json() as Promise<VantageTicker>;
  }));
  return tickers.filter((ticker): ticker is VantageTicker => ticker !== null);
}
