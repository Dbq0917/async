
const DEFAULT_CAPACITY = 10000;
const DEFAULT_RATE_PER_SECOND = 10000;
const DEFAULT_MAX_WAIT_MS = 500;

class RateLimitTimeoutError extends Error {
    constructor(waitMs) {
        super(`rate limit queue wait would exceed ${waitMs}ms; request rejected, no number issued`);
        this.name = 'RateLimitTimeoutError';
        this.code = 'RATE_LIMIT_WAIT_TIMEOUT';
    }
}

function createRateLimiter(options) {
    const settings = Object.assign({
        capacity: DEFAULT_CAPACITY,
        refillPerSecond: DEFAULT_RATE_PER_SECOND,
        maxWaitMs: DEFAULT_MAX_WAIT_MS,
        now: () => Date.now(),
        schedule(fn, ms) {
            const handle = setTimeout(fn, ms);
            if (typeof handle.unref === 'function') {
                handle.unref();
            }
            return handle;
        },
        cancel: (handle) => clearTimeout(handle)
    }, options || {});
    if (typeof settings.schedule !== 'function') {
        settings.schedule = function defaultSchedule(fn, ms) {
            const handle = setTimeout(fn, ms);
            if (typeof handle.unref === 'function') {
                handle.unref();
            }
            return handle;
        };
    }
    if (typeof settings.cancel !== 'function') {
        settings.cancel = (handle) => clearTimeout(handle);
    }

    let tokens = settings.capacity;
    let lastRefillAt = settings.now();
    const queue = [];
    let timer = null;
    const counters = {
        admitted: 0,
        rejectedTimeout: 0
    };

    function refill() {
        const now = settings.now();
        const elapsedMs = now - lastRefillAt;
        if (elapsedMs <= 0) {
            return;
        }
        const added = Math.floor((elapsedMs * settings.refillPerSecond) / 1000);
        if (added > 0) {
            tokens = Math.min(settings.capacity, tokens + added);
            const consumedMs = Math.floor((added * 1000) / settings.refillPerSecond);
            lastRefillAt += consumedMs;
        }
    }

    function stop() {
        if (timer !== null) {
            settings.cancel(timer);
            timer = null;
        }
    }

    function run() {
        timer = null;
        refill();
        const now = settings.now();
        while (queue.length > 0 && queue[0].deadline <= now) {
            const waiter = queue.shift();
            counters.rejectedTimeout += 1;
            waiter.reject(new RateLimitTimeoutError(settings.maxWaitMs));
        }
        while (queue.length > 0 && tokens > 0) {
            const waiter = queue.shift();
            tokens -= 1;
            counters.admitted += 1;
            waiter.resolve();
        }
        if (queue.length === 0) {
            return;
        }
        const msPerToken = 1000 / settings.refillPerSecond;
        const nextTokenAt = now + Math.ceil(msPerToken);
        const nextDeadlineAt = queue[0].deadline;
        const waitMs = Math.max(1, Math.min(nextTokenAt, nextDeadlineAt) - now);
        timer = settings.schedule(run, waitMs);
    }

    function pump() {
        if (timer === null) {
            timer = settings.schedule(run, 0);
        }
    }

    return {
        async acquire() {
            refill();
            if (tokens > 0 && queue.length === 0) {
                tokens -= 1;
                counters.admitted += 1;
                return;
            }
            const now = settings.now();
            const waitMs = (queue.length + 1 - tokens) *
                (1000 / settings.refillPerSecond);
            if (waitMs > settings.maxWaitMs) {
                counters.rejectedTimeout += 1;
                throw new RateLimitTimeoutError(settings.maxWaitMs);
            }
            await new Promise((resolve, reject) => {
                queue.push({ resolve, reject, deadline: now + settings.maxWaitMs });
                pump();
            });
        },

        stop,

        metrics() {
            return Object.assign({
                queued: queue.length,
                tokensAvailable: Math.max(0, tokens)
            }, counters);
        }
    };
}

module.exports = {
    createRateLimiter,
    RateLimitTimeoutError,
    DEFAULT_CAPACITY,
    DEFAULT_RATE_PER_SECOND,
    DEFAULT_MAX_WAIT_MS
};
