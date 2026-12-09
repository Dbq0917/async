
const test = require('node:test');
const assert = require('node:assert');
const {
    validateConfig,
    formatNumber,
    buildMatcher,
    parseNumber
} = require('../lib/rule-template');

const v1 = validateConfig({
    code: 'PURCHASE',
    template: 'CG-{YYYY}-{SEQ}',
    seqDigits: 4,
    yearMode: 'reset'
});

test('formats number with zero-padded sequence', () => {
    assert.strictEqual(formatNumber(v1, 2025, 37), 'CG-2025-0037');
    assert.strictEqual(formatNumber(v1, 2025, 12345), 'CG-2025-12345');
});

test('two-digit year token is supported', () => {
    const config = validateConfig({
        code: 'HT',
        template: 'HT{YY}{SEQ}',
        seqDigits: 3,
        yearMode: 'reset'
    });
    assert.strictEqual(formatNumber(config, 2026, 1), 'HT26001');
});

test('continuous mode may omit the year token', () => {
    const config = validateConfig({
        code: 'LEGACY',
        template: 'LEG-{SEQ}',
        seqDigits: 6,
        yearMode: 'continuous'
    });
    assert.strictEqual(formatNumber(config, 2026, 1), 'LEG-000001');
});

test('rejects templates without a sequence token', () => {
    assert.throws(() => validateConfig({
        code: 'X',
        template: 'X-{YYYY}',
        seqDigits: 4
    }), /must contain \{SEQ\}/);
});

test('reset mode without year token is rejected', () => {
    assert.throws(() => validateConfig({
        code: 'X',
        template: 'X-{SEQ}',
        seqDigits: 4,
        yearMode: 'reset'
    }), /no year token/);
});

test('matcher parses a printed number back into year and seq', () => {
    const matcher = buildMatcher(v1);
    const result = matcher.regex.exec('CG-2025-0037');
    assert.ok(result);
    assert.strictEqual(Number(result[matcher.groups.year4]), 2025);
    assert.strictEqual(Number(result[matcher.groups.seq]), 37);
});

test('parseNumber reports all rule versions matching a printed number', () => {
    const v2Config = validateConfig({
        code: 'PURCHASE',
        template: 'CG-{YYYY}-{SEQ}',
        seqDigits: 5,
        yearMode: 'reset'
    });
    const parsed = parseNumber('CG-2025-0037', [
        { code: 'PURCHASE', version: 1, config: v1, matcher: buildMatcher(v1) },
        { code: 'PURCHASE', version: 2, config: v2Config, matcher: buildMatcher(v2Config) }
    ]);
    assert.ok(parsed);
    assert.strictEqual(parsed.candidates.length, 2);
    assert.strictEqual(parsed.seq, 37);
    assert.strictEqual(parsed.year, 2025);
});

test('parseNumber returns null for unknown number shapes', () => {
    assert.strictEqual(parseNumber('WEIRD-9', [
        { code: 'PURCHASE', version: 1, config: v1, matcher: buildMatcher(v1) }
    ]), null);
});
