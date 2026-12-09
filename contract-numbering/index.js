
const {
    validateConfig,
    formatNumber,
    buildMatcher,
    parseNumber
} = require('./lib/rule-template');
const { createMemoryStore } = require('./lib/memory-store');
const { createPostgresStore, SCHEMA_SQL } = require('./lib/postgres-store');
const {
    createNumberingService,
    RuleNotFoundError,
    SeqExhaustedError
} = require('./lib/numbering-service');
const { createClock, yearOf } = require('./lib/clock');
const {
    createRateLimiter,
    RateLimitTimeoutError
} = require('./lib/rate-limiter');
const { createSegmentAllocator } = require('./lib/allocator');

module.exports = {
    validateConfig,
    formatNumber,
    buildMatcher,
    parseNumber,
    createMemoryStore,
    createPostgresStore,
    createNumberingService,
    createClock,
    yearOf,
    createRateLimiter,
    RateLimitTimeoutError,
    createSegmentAllocator,
    RuleNotFoundError,
    SeqExhaustedError,
    SCHEMA_SQL
};
