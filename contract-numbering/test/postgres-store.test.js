
const test = require('node:test');
const assert = require('node:assert');
const { createPostgresStore } = require('../lib/postgres-store');

function fakePool() {
    const calls = [];
    const sequences = new Map();
    const pool = {
        async query(text, params) {
            calls.push({ text: text.replace(/\s+/g, ' ').trim(), params });
            if (text.includes('INSERT INTO') && text.includes('cn_sequence')) {
                const key = `${params[0]}|${params[1]}|${params[2]}`;
                const size = Number(params[3]);
                const previous = sequences.get(key) || 0;
                sequences.set(key, previous + size);
                return { rows: [{ max_allocated: String(previous + size) }] };
            }
            if (text.includes('INSERT INTO') && text.includes('cn_issued_number')) {
                return { rowCount: 1 };
            }
            return { rows: [], rowCount: 0 };
        }
    };
    return { pool, calls };
}

test('segment upsert advances the high watermark atomically', async () => {
    const { pool } = fakePool();
    const store = createPostgresStore(pool);
    const first = await store.allocateSegment({
        ruleCode: 'PURCHASE',
        version: 1,
        periodKey: 'Y2026',
        size: 100
    });
    const second = await store.allocateSegment({
        ruleCode: 'PURCHASE',
        version: 1,
        periodKey: 'Y2026',
        size: 100
    });
    assert.deepStrictEqual(first, { from: 1, to: 100, maxAllocated: 100 });
    assert.deepStrictEqual(second, { from: 101, to: 200, maxAllocated: 200 });
});

test('issued-number insert parameterizes every persisted column', async () => {
    const { pool, calls } = fakePool();
    const store = createPostgresStore(pool);
    await store.registerIssued({
        fullNumber: 'CG-2026-000001',
        ruleCode: 'PURCHASE',
        version: 1,
        periodKey: 'Y2026',
        seq: 1,
        year: 2026,
        requestId: 'req-1',
        batchId: 'B1',
        issuedAt: 123
    });
    const insert = calls.find((call) => call.text.includes('cn_issued_number'));
    assert.ok(insert);
    assert.deepStrictEqual(insert.params, [
        'CG-2026-000001', 'PURCHASE', 1, 'Y2026', 1, 2026,
        'req-1', 'B1', 123
    ]);
});

test('postgres unique violation 23505 maps to the domain error codes', async () => {
    const pool = {
        async query() {
            const err = new Error('duplicate key value');
            err.code = '23505';
            err.constraint = 'cn_issued_number_pkey';
            throw err;
        }
    };
    const store = createPostgresStore(pool);
    await assert.rejects(
        () => store.registerIssued({ fullNumber: 'X' }),
        (err) => err.code === 'NUMBER_UNIQUE_VIOLATION'
    );
});
