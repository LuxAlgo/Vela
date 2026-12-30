import { PathDrawing } from './PathDrawing';

/** A polyline with a default arrow at the end. */
export class Path extends PathDrawing {
    readonly type = 'path' as const;
}
