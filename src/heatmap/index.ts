// The heatmap module: a time × price grid of values painted as colored cells, behind or in
// front of the candles. `defineHeatmap` registers a heatmap type; `HeatmapGrid` is its data.
export { defineHeatmap } from './define';
export { HeatmapGrid, type HeatmapColumnData, type HeatmapChange, type HeatmapHistogram } from './grid';
export { HEATMAP_PALETTES, buildLut as heatmapLut, paletteStops as heatmapPaletteStops } from './palettes';
export type {
    HeatmapDefinition,
    HeatmapSource,
    HeatmapSourceContext,
    HeatmapView,
    HeatmapScale,
    HeatmapMark,
    HeatmapContours,
    HeatmapCorner,
    HeatmapTransform,
    HeatmapPalette,
    HeatmapPaletteName,
    HeatmapColorStop,
    HeatmapRows,
    HeatmapColumn,
    HeatmapCell,
    HeatmapBucket,
    HeatmapAggregate,
    HeatmapGridOptions,
} from './types';
