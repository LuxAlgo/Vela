# VANTAGE test report

## Baseline

Before the implementation change:

- `npm run typecheck`: passed.
- `npm run lint`: passed with the existing CSS baseline.
- `npm run test -- --run test/vantage-*.test.ts`: 11 tests passed.

## Targeted verification

After adding technical and risk calculations:

- `npm run test -- --run test/vantage-*.test.ts`: 17 tests passed across 5 test files.
- `npm run typecheck`: passed.
- `npm run lint`: passed.
- `npm run build`: passed.
- `npm run build:vantage`: passed.
- Backend health endpoint: passed.
- Live Binance ticker endpoint: passed.
- Live Binance history endpoint: passed.
- Vite frontend: served successfully at `http://localhost:5190`.
- `npm run test`: passed with 315 test files and 4002 tests.

## Not run

A browser probe, full test suite, full lint gate and build had not been run at the time
of this report. These checks remain required before implementation completion.
