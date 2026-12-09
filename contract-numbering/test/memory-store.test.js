
const test = require('node:test');
const assert = require('node:assert');
const { createMemoryStore } = require('../lib/memory-store');

test('concurrent segment allocation never overlaps across logical instances', async () => {
    const store = createMemoryStore();
    const allocations = await Promise.all(
        Array.from({ length: 50 }, () =>
            store.allocateSegment({
                ruleCode: 'PURCHASE',
                version: 1,
                periodKey: 'Y2026',
                size: 100
            }))
    );
    const ranges = allocations
        .map((segment) => [segment.from, segment.to])
        .sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < ranges.length; i += 1) {
        assert.ok(ranges[i][0] > ranges[i - 1][1], 'segments must be disjoint');
    }
    assert.strictEqual(ranges[0][0], 1);
    assert.strictEqual(ranges[ranges.length - 1][1], 5000);
});

test('issued full numbers are protected by a uniqueness guard', async () => {
    const store = createMemoryStore();
    const record = {
        fullNumber: 'CG-2025-000037',
        ruleCode: 'PURCHASE',
        version: 1,
        periodKey: 'Y2025',
        seq: 37,
        year: 2025,
        requestId: null,
        batchId: null
    };
    await store.registerIssued(record);
    await assert.rejects(
        () => store.registerIssued(Object.assign({}, record, { requestId: null })),
        (err) => err.code === 'NUMBER_UNIQUE_VIOLATION'
    );
});

test('request ids are unique, supporting idempotency at the storage layer', async () => {
    const store = createMemoryStore();
    await store.registerIssued({
        fullNumber: 'CG-2025-000001',
        ruleCode: 'PURCHASE',
        version: 1,
        periodKey: 'Y2025',
        seq: 1,
        year: 2025,
        requestId: 'client-1',
        batchId: null
    });
    await assert.rejects(
        () => store.registerIssued({
            fullNumber: 'CG-2025-000002',
            ruleCode: 'PURCHASE',
            version: 1,
            periodKey: 'Y2025',
            seq: 2,
            year: 2025,
            requestId: 'client-1',
            batchId: null
        }),
        (err) => err.code === 'REQUEST_IDEMPOTENCY_VIOLATION'
    );
    const found = await store.findIssuedByRequestId('client-1');
    assert.strictEqual(found.fullNumber, 'CG-2025-000001');
});
