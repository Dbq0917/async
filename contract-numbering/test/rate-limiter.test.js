
const test = require('node:test');
const assert = require('node:assert');
const { createRateLimiter, RateLimitTimeoutError } = require('../lib/rate-limiter');

function fakeTimers(initial) {
    let now = initial;
    let seq = 0;
    const pending = new Map();
    return {
        now: () => now,
        schedule(fn, ms) {
            const handle = ++seq;
            pending.set(handle, { fn, runAt: now + ms });
            return handle;
        },
        cancel(handle) {
            pending.delete(handle);
        },
        async advance(ms) {
            const endAt = now + ms;
            while (true) {
                const due = [...pending.entries()]
                    .filter(([, task]) => task.runAt <= endAt)
                    .sort((a, b) => a[1].runAt - b[1].runAt);
                if (due.length === 0) {
                    break;
                }
                for (const [handle, task] of due) {
                    if (!pending.has(handle)) {
                        continue;
                    }
                    pending.delete(handle);
                    now = Math.max(now, task.runAt);
                    task.fn();
                    await Promise.resolve();
                }
            }
            now = endAt;
        }
    };
}

test('burst fills the 10000-token capacity and excess queues', async () => {
    const timers = fakeTimers(0);
    const limiter = createRateLimiter({
        capacity: 10000,
        refillPerSecond: 10000,
        maxWaitMs: 500,
        now: timers.now,
        schedule: timers.schedule
    });
    let admitted = 0;
    const promises = [];
    for (let i = 0; i < 12000; i += 1) {
        promises.push(limiter.acquire().then(() => { admitted += 1; }));
    }
    await timers.advance(0);
    assert.strictEqual(admitted, 10000);
    assert.strictEqual(limiter.metrics().queued, 2000);

    await timers.advance(200);
    await Promise.all(promises);
    assert.strictEqual(admitted, 12000);
    assert.strictEqual(limiter.metrics().queued, 0);
});

test('requests that would wait beyond 500ms are rejected with no number path', async () => {
    const timers = fakeTimers(0);
    const limiter = createRateLimiter({
        capacity: 10,
        refillPerSecond: 10,
        maxWaitMs: 500,
        now: timers.now,
        schedule: timers.schedule,
        cancel: timers.cancel
    });
    const settled = [];
    for (let i = 0; i < 20; i += 1) {
        settled.push(
            limiter.acquire()
                .then(() => 'ok')
                .catch((err) => err.code)
        );
    }
    await timers.advance(0);
    assert.strictEqual(limiter.metrics().queued, 5);
    await timers.advance(600);
    const outcomes = await Promise.all(settled);
    assert.strictEqual(outcomes.filter((x) => x === 'ok').length, 14);
    assert.strictEqual(
        outcomes.filter((x) => x === 'RATE_LIMIT_WAIT_TIMEOUT').length,
        6
    );
    assert.ok(outcomes.every((x) => x === 'ok' || x === 'RATE_LIMIT_WAIT_TIMEOUT'));
    assert.ok(new RateLimitTimeoutError(500) instanceof Error);
});
