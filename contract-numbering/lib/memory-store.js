
function createMemoryStore(options) {
    const settings = Object.assign({ now: () => Date.now() }, options || {});
    const rules = new Map();
    const sequences = new Map();
    const issuedByNumber = new Map();
    const issuedByRequest = new Map();
    let segmentLock = Promise.resolve();

    function withSegmentLock(work) {
        const run = segmentLock.then(work, work);
        segmentLock = run.then(() => undefined, () => undefined);
        return run;
    }

    function ruleKey(code, version) {
        return `${code}#v${version}`;
    }

    return {
        kind: 'memory',

        now() {
            return settings.now();
        },

        async insertRuleVersion(record) {
            const key = ruleKey(record.code, record.version);
            if (rules.has(key)) {
                const err = new Error(`rule version ${key} already exists`);
                err.code = 'RULE_VERSION_CONFLICT';
                throw err;
            }
            rules.set(key, Object.assign({}, record));
        },

        async getRuleVersion(code, version) {
            const record = rules.get(ruleKey(code, version));
            return record ? Object.assign({}, record) : null;
        },

        async getActiveRule(code) {
            let best = null;
            for (const record of rules.values()) {
                if (record.code !== code || record.status !== 'active') {
                    continue;
                }
                if (!best || record.version > best.version) {
                    best = record;
                }
            }
            return best ? Object.assign({}, best) : null;
        },

        async listRuleVersions(code) {
            return [...rules.values()]
                .filter((record) => record.code === code)
                .sort((a, b) => a.version - b.version)
                .map((record) => Object.assign({}, record));
        },

        async listAllRuleCodes() {
            return [...new Set([...rules.values()].map((record) => record.code))];
        },

        async supersedeRule(code, version, effectiveAt) {
            const record = rules.get(ruleKey(code, version));
            if (!record || record.status !== 'active') {
                const err = new Error(`rule version ${ruleKey(code, version)} is not active`);
                err.code = 'RULE_VERSION_NOT_ACTIVE';
                throw err;
            }
            record.status = 'superseded';
            record.superseded_at = effectiveAt;
        },

        async allocateSegment(params) {
            return withSegmentLock(async () => {
                const { ruleCode, version, periodKey, size } = params;
                if (!Number.isInteger(size) || size < 1) {
                    throw new TypeError('segment size must be a positive integer');
                }
                const key = `${ruleCode}#v${version}#${periodKey}`;
                const current = sequences.get(key);
                const from = current ? current.maxAllocated + 1 : 1;
                const to = from + size - 1;
                sequences.set(key, { maxAllocated: to });
                return { from, to, maxAllocated: to };
            });
        },

        async getHighWatermark(version, periodKey) {
            let max = 0;
            const prefix = `#v${version}#${periodKey}`;
            for (const [key, value] of sequences) {
                if (key.endsWith(prefix) && value.maxAllocated > max) {
                    max = value.maxAllocated;
                }
            }
            return max;
        },

        async registerIssued(record) {
            if (issuedByNumber.has(record.fullNumber)) {
                const err = new Error(`contract number ${record.fullNumber} already issued`);
                err.code = 'NUMBER_UNIQUE_VIOLATION';
                throw err;
            }
            if (record.requestId && issuedByRequest.has(record.requestId)) {
                const err = new Error(`request ${record.requestId} already applied`);
                err.code = 'REQUEST_IDEMPOTENCY_VIOLATION';
                throw err;
            }
            const stored = Object.assign({ issuedAt: settings.now() }, record);
            issuedByNumber.set(record.fullNumber, stored);
            if (record.requestId) {
                issuedByRequest.set(record.requestId, stored);
            }
            return Object.assign({}, stored);
        },

        async findIssuedByRequestId(requestId) {
            const record = issuedByRequest.get(requestId);
            return record ? Object.assign({}, record) : null;
        },

        async getIssued(fullNumber) {
            const record = issuedByNumber.get(fullNumber);
            return record ? Object.assign({}, record) : null;
        },

        async listIssued() {
            return [...issuedByNumber.values()].map((record) => Object.assign({}, record));
        }
    };
}

module.exports = { createMemoryStore };
