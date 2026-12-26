import { PatternDrawing } from './PatternDrawing';

/** Elliott corrective wave — a 4-point polyline: the origin (0) then the end of each wave, labelled A–C. */
export class ElliottCorrection extends PatternDrawing {
    readonly type = 'elliottcorrection' as const;

    vertexLabels(): readonly string[] {
        return ['0', 'A', 'B', 'C'];
    }
}
