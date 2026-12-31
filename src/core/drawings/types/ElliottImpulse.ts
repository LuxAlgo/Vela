import { PatternDrawing } from './PatternDrawing';

/** Elliott impulse wave — a 6-point polyline: the origin (0) then the end of each wave, labelled 1–5. */
export class ElliottImpulse extends PatternDrawing {
    readonly type = 'elliottimpulse' as const;

    vertexLabels(): readonly string[] {
        return ['0', '1', '2', '3', '4', '5'];
    }
}
