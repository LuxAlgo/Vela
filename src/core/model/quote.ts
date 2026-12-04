/**
 * A market's best bid and ask, as a host's live feed gives them: what the chart's bid and
 * ask labels (`bidAskLabels`) and lines (`bidAskLines`) draw. Hand it to the renderer as the
 * `quote` feature on every change — `chart.renderer.set('quote', { bid, ask })` — and `null`
 * when the feed has none (it stops, the market switches, a replay starts). Either side may be
 * missing on its own; a side that isn't a finite number is left off.
 */
export interface Quote {
    bid?: number | null;
    ask?: number | null;
}

/** The quote as the renderer keeps it: each side a finite number or null; null when neither is. */
export function cleanQuote(value: unknown): { bid: number | null; ask: number | null } | null {
    if (!value || typeof value !== 'object') return null;
    const side = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
    const bid = side((value as Quote).bid);
    const ask = side((value as Quote).ask);
    return bid === null && ask === null ? null : { bid, ask };
}
