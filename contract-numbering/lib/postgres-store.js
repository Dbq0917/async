
const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS cn_rule_version (
    rule_code      TEXT        NOT NULL,
    version        INTEGER     NOT NULL,
    config         JSONB       NOT NULL,
    status         TEXT        NOT NULL DEFAULT 'active',
    created_at     BIGINT      NOT NULL,
    effective_at   BIGINT      NOT NULL,
    superseded_at  BIGINT,
    PRIMARY KEY (rule_code, version)
);

CREATE TABLE IF NOT EXISTS cn_sequence (
    rule_code      TEXT        NOT NULL,
    version        INTEGER     NOT NULL,
    period_key     TEXT        NOT NULL,
    max_allocated  INTEGER     NOT NULL,
    PRIMARY KEY (rule_code, version, period_key)
);

CREATE TABLE IF NOT EXISTS cn_issued_number (
    full_number    TEXT PRIMARY KEY,
    rule_code      TEXT    NOT NULL,
    version        INTEGER NOT NULL,
    period_key     TEXT    NOT NULL,
    seq            INTEGER NOT NULL,
    year           INTEGER,
    request_id     TEXT UNIQUE,
    batch_id       TEXT,
    issued_at      BIGINT  NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_cn_issued_rule_period
    ON cn_issued_number (rule_code, version, period_key);
`;

function createPostgresStore(pool, options) {
    const settings = Object.assign({
        now: () => Date.now(),
        schema: 'public'
    }, options || {});
    const table = (name) => `${settings.schema}.${name}`;

    async function query(text, params) {
        return pool.query(text, params);
    }

    return {
        kind: 'postgres',

        now() {
            return settings.now();
        },

        async ensureSchema() {
            await query(SCHEMA_SQL.replace(/cn_/g, `${settings.schema}.cn_`));
        },

        async insertRuleVersion(record) {
            try {
                await query(
                    `INSERT INTO ${table('cn_rule_version')}
                       (rule_code, version, config, status, created_at, effective_at)
                     VALUES ($1, $2, $3, 'active', $4, $5)`,
                    [record.code, record.version, JSON.stringify(record.config),
                        record.createdAt, record.effectiveAt]
                );
            } catch (err) {
                if (err.code === '23505') {
                    const conflict = new Error(
                        `rule version ${record.code}#v${record.version} already exists`
                    );
                    conflict.code = 'RULE_VERSION_CONFLICT';
                    throw conflict;
                }
                throw err;
            }
        },

        async getRuleVersion(code, version) {
            const result = await query(
                `SELECT rule_code, version, config, status, created_at, effective_at,
                        superseded_at
                   FROM ${table('cn_rule_version')}
                  WHERE rule_code = $1 AND version = $2`,
                [code, version]
            );
            return result.rows[0] || null;
        },

        async getActiveRule(code) {
            const result = await query(
                `SELECT rule_code, version, config, status, created_at, effective_at
                   FROM ${table('cn_rule_version')}
                  WHERE rule_code = $1 AND status = 'active'
                  ORDER BY effective_at DESC, version DESC
                  LIMIT 1`,
                [code]
            );
            return result.rows[0] || null;
        },

        async listRuleVersions(code) {
            const result = await query(
                `SELECT rule_code, version, config, status, created_at, effective_at,
                        superseded_at
                   FROM ${table('cn_rule_version')}
                  WHERE rule_code = $1
                  ORDER BY version ASC`,
                [code]
            );
            return result.rows;
        },

        async listAllRuleCodes() {
            const result = await query(
                `SELECT DISTINCT rule_code FROM ${table('cn_rule_version')}`
            );
            return result.rows.map((row) => row.rule_code);
        },

        async supersedeRule(code, version, effectiveAt) {
            const result = await query(
                `UPDATE ${table('cn_rule_version')}
                    SET status = 'superseded', superseded_at = $3
                  WHERE rule_code = $1 AND version = $2 AND status = 'active'`,
                [code, version, effectiveAt]
            );
            if (result.rowCount === 0) {
                const err = new Error(`rule version ${code}#v${version} is not active`);
                err.code = 'RULE_VERSION_NOT_ACTIVE';
                throw err;
            }
        },

        async allocateSegment(params) {
            const { ruleCode, version, periodKey, size } = params;
            const result = await query(
                `INSERT INTO ${table('cn_sequence')}
                       (rule_code, version, period_key, max_allocated)
                 VALUES ($1, $2, $3, $4)
                 ON CONFLICT (rule_code, version, period_key) DO UPDATE
                    SET max_allocated = cn_sequence.max_allocated + $4
                 RETURNING max_allocated`,
                [ruleCode, version, periodKey, size]
            );
            const maxAllocated = Number(result.rows[0].max_allocated);
            return {
                from: maxAllocated - size + 1,
                to: maxAllocated,
                maxAllocated
            };
        },

        async getHighWatermark(version, periodKey) {
            const result = await query(
                `SELECT COALESCE(MAX(max_allocated), 0) AS high
                   FROM ${table('cn_sequence')}
                  WHERE version = $1 AND period_key = $2`,
                [version, periodKey]
            );
            return Number(result.rows[0].high);
        },

        async registerIssued(record) {
            try {
                await query(
                    `INSERT INTO ${table('cn_issued_number')}
                       (full_number, rule_code, version, period_key, seq, year,
                        request_id, batch_id, issued_at)
                     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
                    [record.fullNumber, record.ruleCode, record.version, record.periodKey,
                        record.seq, record.year === undefined ? null : record.year,
                        record.requestId || null, record.batchId || null, record.issuedAt]
                );
            } catch (err) {
                if (err.code === '23505') {
                    if (err.constraint && err.constraint.includes('request_id')) {
                        const conflict = new Error(
                            `request ${record.requestId} already applied`
                        );
                        conflict.code = 'REQUEST_IDEMPOTENCY_VIOLATION';
                        throw conflict;
                    }
                    const conflict = new Error(
                        `contract number ${record.fullNumber} already issued`
                    );
                    conflict.code = 'NUMBER_UNIQUE_VIOLATION';
                    throw conflict;
                }
                throw err;
            }
            return record;
        },

        async findIssuedByRequestId(requestId) {
            const result = await query(
                `SELECT full_number, rule_code, version, period_key, seq, year,
                        request_id, batch_id, issued_at
                   FROM ${table('cn_issued_number')}
                  WHERE request_id = $1`,
                [requestId]
            );
            return result.rows[0] || null;
        },

        async getIssued(fullNumber) {
            const result = await query(
                `SELECT full_number, rule_code, version, period_key, seq, year,
                        request_id, batch_id, issued_at
                   FROM ${table('cn_issued_number')}
                  WHERE full_number = $1`,
                [fullNumber]
            );
            return result.rows[0] || null;
        },

        async listIssued() {
            const result = await query(
                `SELECT full_number, rule_code, version, period_key, seq, year,
                        request_id, batch_id, issued_at
                   FROM ${table('cn_issued_number')}
                  ORDER BY issued_at ASC`
            );
            return result.rows;
        }
    };
}

module.exports = { createPostgresStore, SCHEMA_SQL };
