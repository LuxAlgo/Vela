import { msg } from '../i18n/message';
import type { MessageLike } from '../i18n/types';
import type { Drawing } from './Drawing';
import type { SettingsField } from './schema';

export type LineMarker = 'none' | 'circle' | 'arrow';
export type MarkerSide = 'start' | 'end';

export const MARKER_OPTIONS: ReadonlyArray<{ value: LineMarker; label: MessageLike }> = [
    { value: 'none', label: msg('drawing.option.none', 'None') },
    { value: 'circle', label: msg('drawing.option.circle', 'Circle') },
    { value: 'arrow', label: msg('drawing.option.arrow', 'Arrow') },
];

export const MARKER_FIELDS = [
    { path: 'style.startMarker', label: msg('drawing.field.startMarker', 'Start marker'), kind: 'select', options: MARKER_OPTIONS, group: 'line' },
    { path: 'style.endMarker', label: msg('drawing.field.endMarker', 'End marker'), kind: 'select', options: MARKER_OPTIONS, group: 'line' },
] as const satisfies readonly SettingsField[];

/** Before markers, Path always ended in an arrow and only Trend Line and Arrow read the flags. */
export function lineMarker({ type, style }: Pick<Drawing, 'type' | 'style'>, side: MarkerSide): LineMarker {
    const marker = side === 'start' ? style.startMarker : style.endMarker;
    if (marker === 'none' || marker === 'circle' || marker === 'arrow') return marker;
    if (type === 'path' && side === 'end') return 'arrow';
    if (type !== 'trendline' && type !== 'arrow') return 'none';
    return (side === 'start' ? style.arrowLeft : style.arrowRight) ? 'arrow' : 'none';
}
