// The built-in heatmap color ramps, low values first. This file is the one place their
// colors are written down (`test/color-literals.test.ts` lists it): data only.
import type { HeatmapPaletteName } from './types';

/** `redgreen` is not here: it is built from the chart's rising and falling colors. */
export const HEATMAP_RAMPS: Record<Exclude<HeatmapPaletteName, 'redgreen'>, readonly string[]> = {
    viridis: ['#440154', '#482878', '#3e4989', '#31688e', '#26828e', '#1f9e89', '#35b779', '#6ece58', '#b5de2b', '#fde725'],
    magma: ['#000004', '#180f3d', '#440f76', '#721f81', '#9e2f7f', '#cd4071', '#f1605d', '#fd9668', '#feca8d', '#fcfdbf'],
    inferno: ['#000004', '#1b0c41', '#4a0c6b', '#781c6d', '#a52c60', '#cf4446', '#ed6925', '#fb9b06', '#f7d13d', '#fcffa4'],
    plasma: ['#0d0887', '#46039f', '#7201a8', '#9c179e', '#bd3786', '#d8576b', '#ed7953', '#fb9f3a', '#fdca26', '#f0f921'],
    cividis: ['#00224e', '#123570', '#3b496c', '#575d6d', '#707173', '#8a8678', '#a59c74', '#c3b369', '#e1cc55', '#fee838'],
    turbo: ['#30123b', '#4662d7', '#36aaf9', '#1ae4b6', '#72fe5e', '#c7ef34', '#faba39', '#f66b19', '#ca2a04', '#7a0403'],
    ice: ['#03051a', '#0b1f4d', '#134a8e', '#1e7fc2', '#4fb3e0', '#a5dcf0', '#e8f8ff'],
    fire: ['#1a0500', '#5c0f00', '#a62100', '#e04e00', '#ff8a1f', '#ffc857', '#fff3c4'],
    mono: ['rgba(125,135,155,0.10)', 'rgba(150,160,180,0.55)', '#f2f4f8'],
    redblue: ['#b2182b', '#d6604d', '#f4a582', '#fddbc7', '#f7f7f7', '#d1e5f0', '#92c5de', '#4393c3', '#2166ac'],
    coolwarm: ['#3b4cc0', '#6f92f3', '#aac7fd', '#dddddd', '#f7b89c', '#e7755b', '#b40426'],
    spectral: ['#9e0142', '#d53e4f', '#f46d43', '#fdae61', '#fee08b', '#ffffbf', '#e6f598', '#abdda4', '#66c2a5', '#3288bd', '#5e4fa2'],
};
