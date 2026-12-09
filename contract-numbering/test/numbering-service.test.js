
const test = require('node:test');
const assert = require('node:assert');
const { createMemoryStore } = require('../lib/memory-store');
const { createNumberingService } = require('../lib/numbering-service');

function fakeClock(initialMs) {
    let current = initialMs;
    let seq = 0;
    const pending = new Map();
    return {
        now: () => current,
        setNow(value) { current = value; },
        advance(ms) { current += ms; },
        schedule(fn, ms) {
            const handle = ++seq;
            pending.set(handle, { fn, runAt: current + ms });
            return handle;
        },
        cancel(handle) {
            pending.delete(handle);
        },
        async flush() {
            const maxRounds = 1000000;
            let rounds = 0;
            let previousTime = current;
            while (pending.size > 0 && rounds < maxRounds) {
                rounds += 1;
                const next = [...pending.values()].reduce(
                    (min, task) => Math.min(min, task.runAt),
                    Infinity
                );
                current = Math.max(current, next);
                if (current === previousTime && rounds > 1) {
                    current += 1;
                }
                previousTime = current;
                const due = [...pending.entries()]
                    .filter(([, task]) => task.runAt <= current)
                    .sort((a, b) => a[1].runAt - b[1].runAt);
                for (const [handle, task] of due) {
                    if (!pending.has(handle)) {
                        continue;
                    }
                    pending.delete(handle);
                    task.fn();
                    await Promise.resolve();
                }
            }
        }
    };
}

async function buildService(timers, options) {
    const store = createMemoryStore({ now: timers.now });
    const service = createNumberingService(store, Object.assign({
        timeZone: 'UTC',
        segmentSize: 7,
        lowWatermark: 2,
        capacity: 100000,
        refillPerSecond: 100000,
        maxWaitMs: 5000,
        schedule: timers.schedule,
        cancel: timers.cancel
    }, options || {}));
    return { store, service };
}

const RESET_RULE = {
    code: 'PURCHASE',
    template: 'CG-{YYYY}-{SEQ}',
    seqDigits: 6,
    yearMode: 'reset'
};

test('publishing a rule returns version 1 and issues 0001 first', async () => {
    const timers = fakeClock(Date.UTC(2025, 0, 1));
    const { service } = await buildService(timers);
    const published = await service.publishRule(RESET_RULE);
    assert.strictEqual(published.version, 1);
    const number = await service.issueNumber({ ruleCode: 'PURCHASE' });
    assert.strictEqual(number.fullNumber, 'CG-2025-000001');
});

test('10000 concurrent applications produce zero duplicates', async () => {
    const timers = fakeClock(Date.UTC(2025, 0, 1));
    const { service } = await buildService(timers);
    await service.publishRule(RESET_RULE);
    const requests = [];
    for (let i = 0; i < 10000; i += 1) {
        requests.push(service.issueNumber({
            ruleCode: 'PURCHASE',
            batchId: 'B1',
            requestId: `req-${i}`
        }));
    }
    const results = await Promise.all(requests);
    const numbers = results.map((r) => r.fullNumber);
    assert.strictEqual(new Set(numbers).size, 10000);
    const seqs = results.map((r) => r.seq).sort((a, b) => a - b);
    assert.deepStrictEqual(seqs[0], 1);
    assert.deepStrictEqual(seqs[9999], 10000);
});

test('a new rule version applies to the next request but never changes issued numbers', async () => {
    const timers = fakeClock(Date.UTC(2025, 5, 1));
    const { store, service } = await buildService(timers);
    await service.publishRule(RESET_RULE);
    const before = await service.issueNumber({ ruleCode: 'PURCHASE', requestId: 'a' });
    assert.strictEqual(before.fullNumber, 'CG-2025-000001');

    await service.publishRule({
        code: 'PURCHASE',
        template: 'HT-{YYYY}-{SEQ}',
        seqDigits: 6,
        yearMode: 'reset'
    });
    const after = await service.issueNumber({ ruleCode: 'PURCHASE', requestId: 'b' });
    assert.strictEqual(after.version, 2);
    assert.strictEqual(after.fullNumber, 'HT-2025-000001');

    const oldOne = await service.lookup('CG-2025-000001');
    assert.ok(oldOne);
    assert.strictEqual(oldOne.version, 1);
    const stored = await store.getIssued('CG-2025-000001');
    assert.strictEqual(stored.fullNumber, 'CG-2025-000001');
});

test('yearly reset restarts at 001 while last year numbers stay queryable', async () => {
    const timers = fakeClock(Date.UTC(2025, 11, 31, 23, 59));
    const { service } = await buildService(timers);
    await service.publishRule(RESET_RULE);
    const dec = await service.issueNumber({ ruleCode: 'PURCHASE', requestId: 'd1' });
    assert.strictEqual(dec.fullNumber, 'CG-2025-000001');

    timers.setNow(Date.UTC(2026, 0, 1, 0, 1));
    const jan = await service.issueNumber({ ruleCode: 'PURCHASE', requestId: 'j1' });
    assert.strictEqual(jan.fullNumber, 'CG-2026-000001');

    assert.ok(await service.lookup('CG-2025-000001'));
    assert.ok(await service.lookup('CG-2026-000001'));
});

test('continuous mode keeps counting across the year boundary', async () => {
    const timers = fakeClock(Date.UTC(2025, 11, 31, 23, 59));
    const { service } = await buildService(timers);
    await service.publishRule({
        code: 'LEGACY',
        template: 'LEG-{SEQ}',
        seqDigits: 6,
        yearMode: 'continuous'
    });
    const first = await service.issueNumber({ ruleCode: 'LEGACY', requestId: 'c1' });
    assert.strictEqual(first.fullNumber, 'LEG-000001');

    timers.setNow(Date.UTC(2026, 0, 1));
    const second = await service.issueNumber({ ruleCode: 'LEGACY', requestId: 'c2' });
    assert.strictEqual(second.fullNumber, 'LEG-000002');
    assert.strictEqual(second.periodKey, 'continuous');
});

test('idempotent requestId replays the original number instead of issuing again', async () => {
    const timers = fakeClock(Date.UTC(2025, 0, 1));
    const { service } = await buildService(timers);
    await service.publishRule(RESET_RULE);
    const first = await service.issueNumber({ ruleCode: 'PURCHASE', requestId: 'dup-1' });
    const replay = await service.issueNumber({ ruleCode: 'PURCHASE', requestId: 'dup-1' });
    assert.strictEqual(replay.fullNumber, first.fullNumber);
    assert.strictEqual(replay.idempotentReplay, true);
});

test('concurrent calls sharing one requestId resolve to a single number', async () => {
    const timers = fakeClock(Date.UTC(2025, 0, 1));
    const { store, service } = await buildService(timers);
    await service.publishRule(RESET_RULE);
    const results = await Promise.all(
        Array.from({ length: 20 }, () =>
            service.issueNumber({ ruleCode: 'PURCHASE', requestId: 'same-id' }))
    );
    const numbers = new Set(results.map((r) => r.fullNumber));
    assert.strictEqual(numbers.size, 1);
    const issued = await store.listIssued();
    assert.strictEqual(issued.length, 1);
});

test('two batches draw from one global sequence and never share a number', async () => {
    const timers = fakeClock(Date.UTC(2025, 0, 1));
    const { service } = await buildService(timers);
    await service.publishRule(RESET_RULE);
    const batchA = [];
    const batchB = [];
    for (let i = 0; i < 37; i += 1) {
        batchA.push(service.issueNumber({
            ruleCode: 'PURCHASE',
            batchId: 'BATCH-A',
            requestId: `a-${i}`
        }));
        batchB.push(service.issueNumber({
            ruleCode: 'PURCHASE',
            batchId: 'BATCH-B',
            requestId: `b-${i}`
        }));
    }
    const all = await Promise.all([...batchA, ...batchB]);
    const numbers = new Set(all.map((r) => r.fullNumber));
    assert.strictEqual(numbers.size, 74);
    const seqs = new Set(all.map((r) => r.seq));
    assert.strictEqual(seqs.size, 74);
    const fromA = all.filter((r) => r.batchId === 'BATCH-A').map((r) => r.fullNumber);
    const fromB = all.filter((r) => r.batchId === 'BATCH-B').map((r) => r.fullNumber);
    const overlap = fromA.filter((number) => fromB.includes(number));
    assert.deepStrictEqual(overlap, []);
});

test('old printed numbers remain parseable after the rule changes', async () => {
    const timers = fakeClock(Date.UTC(2025, 0, 1));
    const { service } = await buildService(timers);
    await service.publishRule(RESET_RULE);
    await service.issueNumber({ ruleCode: 'PURCHASE', requestId: 'p1' });
    await service.publishRule({
        code: 'PURCHASE',
        template: 'HT-{YY}-{SEQ}',
        seqDigits: 5,
        yearMode: 'reset'
    });
    const parsed = await service.parse('CG-2025-000001');
    assert.ok(parsed);
    assert.strictEqual(parsed.ruleCode, 'PURCHASE');
    assert.strictEqual(parsed.version, 1);
    assert.strictEqual(parsed.seq, 1);

    const unknown = await service.parse('NOPE-0000');
    assert.strictEqual(unknown, null);
});

test('sequence space exhaustion throws instead of truncating into collisions', async () => {
    const timers = fakeClock(Date.UTC(2025, 0, 1));
    const { service } = await buildService(timers, { segmentSize: 5 });
    await service.publishRule({
        code: 'TINY',
        template: 'T-{YYYY}-{SEQ}',
        seqDigits: 1,
        yearMode: 'reset'
    });
    for (let i = 0; i < 9; i += 1) {
        await service.issueNumber({ ruleCode: 'TINY', requestId: `t-${i}` });
    }
    await assert.rejects(
        () => service.issueNumber({ ruleCode: 'TINY', requestId: 't-9' }),
        (err) => err.code === 'SEQ_EXHAUSTED'
    );
});

test('issuing from an unknown rule code fails without creating any number', async () => {
    const timers = fakeClock(Date.UTC(2025, 0, 1));
    const { store, service } = await buildService(timers);
    await assert.rejects(
        () => service.issueNumber({ ruleCode: 'MISSING' }),
        (err) => err.code === 'RULE_NOT_FOUND'
    );
    assert.deepStrictEqual(await store.listIssued(), []);
});

test('end-to-end rate limit rejects overload beyond the 500ms queue', async () => {
    let fixedNow = Date.UTC(2025, 0, 1);
    const store = createMemoryStore({ now: () => fixedNow });
    const service = createNumberingService(store, {
        timeZone: 'UTC',
        segmentSize: 50,
        capacity: 100,
        refillPerSecond: 200,
        maxWaitMs: 500
    });
    await service.publishRule(RESET_RULE);
    const pending = Promise.allSettled(
        Array.from({ length: 400 }, (_, i) =>
            service.issueNumber({ ruleCode: 'PURCHASE', requestId: `load-${i}` }))
    );
    await new Promise((resolve) => setTimeout(resolve, 700));
    fixedNow += 700;
    const outcomes = await pending;
    const fulfilled = outcomes.filter((o) => o.status === 'fulfilled');
    const rejected = outcomes.filter((o) => o.status === 'rejected');
    assert.ok(fulfilled.length >= 100);
    assert.ok(rejected.length > 0);
    assert.ok(rejected.every((o) => o.reason.code === 'RATE_LIMIT_WAIT_TIMEOUT'));
    const numbers = fulfilled.map((o) => o.value.fullNumber);
    assert.strictEqual(new Set(numbers).size, numbers.length);
});
