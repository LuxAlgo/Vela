import type { Unsubscribe } from './types';

/**
 * A once-per-second wall-clock pulse. Every subscriber receives the SAME `now` for a
 * given second, so chrome that displays time (a bottom-bar clock, a countdown-to-bar-close
 * chip) can be driven from one source and never disagrees about which second it is.
 */
export interface WallClock {
    /** Called shortly after every wall-clock second boundary with that instant (epoch ms). */
    onTick(cb: (now: number) => void): Unsubscribe;
}

/** Headroom past the boundary so a timer that fires a hair early still lands in the new second. */
const BOUNDARY_SLACK_MS = 5;

/** The most a candle can prove the device clock slow by. A bigger gap points at the
 *  candle's own time (a feed with bad timestamps), not at this device. */
const MAX_CORRECTION_MS = 2 * 60_000;

/** The longest candle that may teach the correction. Daily and longer candles can be dated
 *  by trading day — a futures daily that opens the evening before carries the next date —
 *  so they sit ahead of a correct clock and prove nothing about it. */
const MAX_LEARNING_INTERVAL_MS = 60 * 60_000;

/** A change this big between the device clock and the monotonic clock means the device
 *  clock was set (an OS time sync, a manual change) or the machine slept. */
const CLOCK_STEP_MS = 1_000;

/** The slowest server answer worth trusting: it can be off by up to half its round trip.
 *  A request out for longer is given up on, so one that never settles can't hold back the
 *  next ask. */
const MAX_ROUND_TRIP_MS = 5_000;

/** A round trip this short is precise enough: no further answer is asked for. */
const PRECISE_ROUND_TRIP_MS = 100;

/** Answers asked for per ask; the most precise is kept (the first request of a page often
 *  pays for opening the connection). */
const ANSWERS_PER_ASK = 3;

/** Ask the server again this long after an answer: device clocks drift between OS time syncs. */
const RESYNC_MS = 30 * 60_000;

/** After an ask fails (the server is down, the page is offline), wait this long to ask
 *  again, then twice as long after each further failure, up to {@link MAX_RETRY_MS}. */
const FIRST_RETRY_MS = 5_000;
const MAX_RETRY_MS = 60_000;

/** An answer further than this from the device clock is a broken answer (seconds instead of
 *  milliseconds), not a device clock that far off. */
const MAX_SERVER_OFFSET_MS = 30 * 24 * 60 * 60_000;

const monotonicNow = (): number => (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now());

/**
 * Asks the host's server for its current time: resolves with epoch milliseconds, rejects
 * when it can't. The answer must be read from the server each time, never from a cache: a
 * cached answer is a stale time.
 */
export type ServerTimeSource = () => Promise<number>;

/**
 * The device clock, corrected to the time candles open on. Time chrome (the countdown to
 * bar close, the bottom-bar clock) reads this device's clock, but candles open on the
 * exchange's, so a device clock that runs off shows a countdown that is off by as much: a
 * clock 20 s fast ends every 1-minute countdown 20 s early and hides it until the next
 * candle arrives; a clock 4 s slow shows `01:04` the moment the next candle lands.
 *
 * With a server time source ({@link ClockCorrection.setServerTimeSource}) it reads the
 * server's time. An answer gives that time to within half its round trip; the most precise
 * answer is kept, and a less precise one replaces it only when the two can't both be
 * right. The server is asked again every {@link RESYNC_MS}, when the device clock is set
 * or the machine sleeps, and after a failed ask ({@link FIRST_RETRY_MS} later, then twice
 * as long each time, up to {@link MAX_RETRY_MS}). Nothing here runs on a timer: an ask
 * that is due goes out on the next read.
 *
 * Live candles add what they can prove. A candle can't arrive before it opens, so one
 * whose open time is still ahead of the clock when it arrives proves the clock slow by at
 * least that gap. The largest gap seen is kept (intraday candles only, gaps up to
 * {@link MAX_CORRECTION_MS}) and added. A fast clock leaves no trace in candle times, so
 * only a server can correct one. Candles also check the server: one that is forming on the
 * device's clock but opens more than {@link MAX_CORRECTION_MS} ahead of the server's
 * answer shows that answer stale, and it is dropped.
 *
 * Everything learned is forgotten when the device clock is set or the machine sleeps: it
 * no longer applies. Until the server answers again, the device clock stands in.
 */
export class ClockCorrection {
    /** How far behind candles prove the clock runs, past the server's answer, in ms (0: nothing proves it slow). */
    private behindMs = 0;
    /** Device clock minus monotonic clock at the last read: a jump in it is a clock step. */
    private skew: number | null = null;
    private source: ServerTimeSource | null = null;
    /** The server's time minus the device's, from the answer in use (null: none). */
    private serverOffset: number | null = null;
    /** How far off the answer in use can be: half its round trip. */
    private serverError = Infinity;
    /** Monotonic time the next ask is due: {@link RESYNC_MS} after an answer, sooner after a failed ask. */
    private nextAskAt = -Infinity;
    /** The wait after the next failed ask. */
    private retryMs = FIRST_RETRY_MS;
    /** The ask in flight, and the monotonic time its latest request left. */
    private asking: Promise<void> | null = null;
    private sentAt = 0;
    /** Bumped to drop the answers of requests already out: the source changed, the device
     *  clock stepped, or a request went unanswered too long. */
    private epoch = 0;

    constructor(
        private readonly deviceNow: () => number = () => Date.now(),
        private readonly monotonic: () => number = monotonicNow,
    ) {}

    /** A candle opening at `openMs`, on an `intervalMs` cadence, has just arrived. */
    observeCandle(openMs: number, intervalMs: number): void {
        if (!Number.isFinite(openMs) || !(intervalMs > 0) || intervalMs > MAX_LEARNING_INTERVAL_MS) return;
        const device = this.readDevice();
        let ahead = openMs - device - (this.serverOffset ?? 0);
        // No candle opens that far ahead of a right clock. When this one is forming on the
        // device's own clock, the server's answer is the one that is off (a cached response).
        const formingOnDevice = openMs - device <= MAX_CORRECTION_MS && device - openMs <= intervalMs + MAX_CORRECTION_MS;
        if (this.serverOffset !== null && ahead > MAX_CORRECTION_MS && formingOnDevice) {
            console.warn('[vela] clockCorrection: a live candle opens more than 2 minutes after the time the server time source gave, so that answer is dropped. Is the answer cached?');
            this.serverOffset = null;
            this.serverError = Infinity;
            this.behindMs = 0;
            ahead = openMs - device;
        }
        if (ahead > this.behindMs && ahead <= MAX_CORRECTION_MS) this.behindMs = ahead;
    }

    /**
     * Read the time from the host's server instead of trusting this device's clock: the
     * library's answer to a device clock that runs fast, which candles can't prove. The
     * source is asked right away and again as described on the class. `null` goes back to
     * the device clock.
     *
     * The returned promise settles when the source has answered that first ask, usably or
     * not. Don't make a page wait on it: it stays pending for as long as the source's own
     * promise does.
     */
    setServerTimeSource(source: ServerTimeSource | null): Promise<void> {
        this.source = source;
        this.forgetServer();
        this.behindMs = 0;
        return source ? this.ask() : Promise.resolve();
    }

    /**
     * One answer from the server, for a host that already receives the server's time (a
     * socket's greeting, say): `serverMs` is the server's time (epoch ms) and `roundTripMs`
     * how long the exchange took. Call it the moment the answer arrives.
     *
     * Returns whether the answer can be trusted: one slower than {@link MAX_ROUND_TRIP_MS}
     * or one that isn't a time in milliseconds is ignored. An answer less precise than the
     * one in use, and in agreement with it, leaves that one in use.
     */
    observeServerTime(serverMs: number, roundTripMs: number): boolean {
        if (!Number.isFinite(serverMs) || !Number.isFinite(roundTripMs) || roundTripMs < 0 || roundTripMs > MAX_ROUND_TRIP_MS) return false;
        const offset = serverMs + roundTripMs / 2 - this.readDevice();
        if (Math.abs(offset) > MAX_SERVER_OFFSET_MS) return false;
        const error = roundTripMs / 2;
        const inUse = this.serverOffset;
        if (inUse === null || error <= this.serverError || Math.abs(offset - inUse) > error + this.serverError) {
            // Candles proved the clock at least `behindMs` past the answer this one replaces:
            // keep the part of that proof the new answer doesn't already cover.
            if (this.behindMs > 0) this.behindMs = Math.max(0, (inUse ?? 0) + this.behindMs - offset);
            this.serverOffset = offset;
            this.serverError = error;
        }
        this.nextAskAt = this.monotonic() + RESYNC_MS;
        this.retryMs = FIRST_RETRY_MS;
        return true;
    }

    /** How far the corrected clock is from the device clock, in ms: positive when the device runs slow, negative when it runs fast. */
    get offsetMs(): number {
        this.readDevice();
        return (this.serverOffset ?? 0) + this.behindMs;
    }

    /** The corrected time (epoch ms): the server's time when it has answered, plus any lag candles prove. */
    now(): number {
        const device = this.readDevice();
        this.askIfDue();
        return device + (this.serverOffset ?? 0) + this.behindMs;
    }

    /** Forget what was learned (the next read asks the server again, when there is one). */
    reset(): void {
        this.behindMs = 0;
        this.skew = null;
        this.forgetServer();
    }

    private forgetServer(): void {
        this.epoch++;
        this.asking = null;
        this.serverOffset = null;
        this.serverError = Infinity;
        this.nextAskAt = -Infinity;
        this.retryMs = FIRST_RETRY_MS;
    }

    private askIfDue(): void {
        if (!this.source) return;
        const mono = this.monotonic();
        if (this.asking) {
            if (mono - this.sentAt <= MAX_ROUND_TRIP_MS) return;
            // Its answer would be too late to use, and the request may never settle.
            this.epoch++;
            this.asking = null;
        }
        if (mono >= this.nextAskAt) void this.ask();
    }

    /** Ask the source for up to {@link ANSWERS_PER_ASK} answers, stopping at a precise one or at one that can't be used. */
    private ask(): Promise<void> {
        const source = this.source;
        if (!source) return Promise.resolve();
        this.readDevice(); // what a clock step during the first request is measured against
        const epoch = this.epoch;
        // Booked as a failed ask before the source runs: an answer that can be used moves
        // the next ask out to RESYNC_MS, and a source that reads this clock can't ask again.
        this.nextAskAt = this.monotonic() + this.retryMs;
        this.retryMs = Math.min(this.retryMs * 2, MAX_RETRY_MS);
        const run = async (): Promise<void> => {
            for (let i = 0; i < ANSWERS_PER_ASK; i++) {
                const sentAt = this.monotonic();
                this.sentAt = sentAt;
                let serverMs: number;
                try {
                    serverMs = await source();
                } catch {
                    return;
                }
                // A clock step while the request was out voids its answer: the read notices one.
                this.readDevice();
                if (epoch !== this.epoch) return;
                const roundTrip = this.monotonic() - sentAt;
                if (!this.observeServerTime(serverMs, roundTrip) || roundTrip <= PRECISE_ROUND_TRIP_MS) return;
            }
        };
        const asking: Promise<void> = run().finally(() => {
            if (this.asking === asking) this.asking = null;
        });
        this.asking = asking;
        return asking;
    }

    /** Read the device clock, dropping everything learned when the clock was set or the machine slept. */
    private readDevice(): number {
        const device = this.deviceNow();
        const skew = device - this.monotonic();
        if (this.skew !== null && Math.abs(skew - this.skew) > CLOCK_STEP_MS) {
            this.behindMs = 0;
            this.forgetServer();
        }
        this.skew = skew;
        return device;
    }
}

/** The page's one correction: every chart teaches it and every time display reads it. */
export const clockCorrection = new ClockCorrection();

/**
 * A {@link WallClock} aligned to the wall clock's second boundaries. Free-running
 * `setInterval(1000)` timers start at an arbitrary sub-second phase and slide against
 * each other, so two of them sample different seconds part of the time; this one
 * re-arms a `setTimeout` to the NEXT boundary after every tick, so it fires just past
 * `hh:mm:ss.000` regardless of when it was started or how long the callback took (a
 * throttled background tab simply skips seconds — it never drifts). Runs only while it
 * has subscribers: zero idle timers when nothing displays time. Its seconds are those of
 * the corrected clock ({@link clockCorrection}) unless it is given another.
 */
export class SecondClock implements WallClock {
    private readonly subs = new Set<(now: number) => void>();
    private timer: ReturnType<typeof setTimeout> | null = null;

    constructor(private readonly now: () => number = () => clockCorrection.now()) {}

    onTick(cb: (now: number) => void): Unsubscribe {
        this.subs.add(cb);
        if (this.timer == null) this.arm();
        return () => {
            this.subs.delete(cb);
            if (this.subs.size === 0 && this.timer != null) {
                clearTimeout(this.timer);
                this.timer = null;
            }
        };
    }

    /** Milliseconds from `now` to just past the next second boundary. */
    static delayToNextSecond(now: number): number {
        const intoSecond = ((now % 1000) + 1000) % 1000;
        return 1000 - intoSecond + BOUNDARY_SLACK_MS;
    }

    private arm(): void {
        this.timer = setTimeout(() => {
            this.timer = null;
            const now = this.now();
            for (const cb of this.subs) cb(now);
            if (this.subs.size > 0) this.arm();
        }, SecondClock.delayToNextSecond(this.now()));
    }
}
