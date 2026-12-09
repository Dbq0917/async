
const {
    validateConfig,
    formatNumber,
    buildMatcher,
    parseNumber
} = require('./rule-template');
const { createClock } = require('./clock');
const { createSegmentAllocator } = require('./allocator');
const { createRateLimiter } = require('./rate-limiter');

class RuleNotFoundError extends Error {
    constructor(ruleCode) {
        super(`no active rule version found for rule code "${ruleCode}"`);
        this.name = 'RuleNotFoundError';
        this.code = 'RULE_NOT_FOUND';
    }
}

class SeqExhaustedError extends Error {
    constructor(ruleCode, version, seqDigits) {
        super(
            `rule ${ruleCode}#v${version} exhausted its ${seqDigits}-digit sequence space; ` +
            'publish a new rule version instead of truncating numbers'
        );
        this.name = 'SeqExhaustedError';
        this.code = 'SEQ_EXHAUSTED';
    }
}

function createNumberingService(store, options) {
    const settings = Object.assign({
        timeZone: 'Asia/Shanghai',
        segmentSize: 100,
        lowWatermark: 20,
        capacity: 10000,
        refillPerSecond: 10000,
        maxWaitMs: 500
    }, options || {});
    const clock = createClock({ now: store.now.bind(store), timeZone: settings.timeZone });
    const allocator = createSegmentAllocator(store, {
        segmentSize: settings.segmentSize,
        lowWatermark: settings.lowWatermark
    });
    const limiter = createRateLimiter({
        capacity: settings.capacity,
        refillPerSecond: settings.refillPerSecond,
        maxWaitMs: settings.maxWaitMs,
        now: store.now.bind(store),
        schedule: settings.schedule,
        cancel: settings.cancel
    });
    const versionCache = new Map();

    async function loadVersion(ruleCode, version) {
        const cacheKey = `${ruleCode}#v${version}`;
        if (versionCache.has(cacheKey)) {
            return versionCache.get(cacheKey);
        }
        const record = await store.getRuleVersion(ruleCode, version);
        if (!record) {
            throw new RuleNotFoundError(ruleCode);
        }
        const config = typeof record.config === 'string'
            ? JSON.parse(record.config)
            : record.config;
        const entry = {
            code: ruleCode,
            version: record.version,
            status: record.status,
            config: validateConfig(config),
            matcher: buildMatcher(validateConfig(config))
        };
        versionCache.set(cacheKey, entry);
        return entry;
    }

    async function publishRule(config) {
        const validConfig = validateConfig(config);
        const existing = await store.listRuleVersions(validConfig.code);
        const version = existing.length === 0 ? 1 : existing.length + 1;
        const now = clock.now();
        const record = {
            code: validConfig.code,
            version,
            config: validConfig,
            status: 'active',
            createdAt: now,
            effectiveAt: now
        };
        await store.insertRuleVersion(record);
        if (existing.length > 0) {
            const previous = existing[existing.length - 1];
            if (previous.status === 'active') {
                await store.supersedeRule(previous.code, previous.version, now);
            }
        }
        versionCache.delete(`${validConfig.code}#v${version}`);
        return {
            ruleCode: validConfig.code,
            version,
            effectiveAt: now,
            config: validConfig
        };
    }

    function periodKeyFor(entry, year) {
        return entry.config.yearMode === 'continuous' ? 'continuous' : `Y${year}`;
    }

    async function issueNumber(request) {
        const ruleCode = request.ruleCode;
        if (!ruleCode) {
            throw new TypeError('issueNumber requires a "ruleCode"');
        }
        if (request.requestId) {
            const replay = await store.findIssuedByRequestId(request.requestId);
            if (replay) {
                return Object.assign({ idempotentReplay: true }, replay);
            }
        }
        await limiter.acquire();

        const active = await store.getActiveRule(ruleCode);
        if (!active) {
            throw new RuleNotFoundError(ruleCode);
        }
        const entry = await loadVersion(ruleCode, active.version);
        const year = clock.currentYear();
        const periodKey = periodKeyFor(entry, year);
        const seq = await allocator.nextSeq(ruleCode, entry.version, periodKey);

        const maxSeq = 10 ** entry.config.seqDigits - 1;
        if (seq > maxSeq) {
            throw new SeqExhaustedError(ruleCode, entry.version, entry.config.seqDigits);
        }

        const fullNumber = formatNumber(entry.config, year, seq);
        const record = {
            fullNumber,
            ruleCode,
            version: entry.version,
            periodKey,
            seq,
            year: entry.config.hasYearToken ? year : null,
            requestId: request.requestId || null,
            batchId: request.batchId || null,
            issuedAt: clock.now()
        };
        try {
            await store.registerIssued(record);
        } catch (err) {
            if (err.code === 'REQUEST_IDEMPOTENCY_VIOLATION') {
                const replay = await store.findIssuedByRequestId(request.requestId);
                if (replay) {
                    return Object.assign({ idempotentReplay: true }, replay);
                }
            }
            throw err;
        }
        return record;
    }

    async function lookup(fullNumber) {
        return store.getIssued(fullNumber);
    }

    async function parse(fullNumber) {
        const codes = await store.listAllRuleCodes();
        const versions = [];
        for (const code of codes) {
            for (const record of await store.listRuleVersions(code)) {
                const entry = await loadVersion(code, record.version);
                versions.push(entry);
            }
        }
        return parseNumber(fullNumber, versions);
    }

    async function listRuleVersions(ruleCode) {
        return store.listRuleVersions(ruleCode);
    }

    async function drain() {
        await allocator.drain();
    }

    return {
        publishRule,
        issueNumber,
        lookup,
        parse,
        listRuleVersions,
        drain,
        limiter
    };
}

module.exports = {
    createNumberingService,
    RuleNotFoundError,
    SeqExhaustedError
};
