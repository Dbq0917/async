
const TOKEN_YEAR4 = '{YYYY}';
const TOKEN_YEAR2 = '{YY}';
const TOKEN_SEQ = '{SEQ}';

const YEAR_MODES = new Set(['reset', 'continuous']);

function escapeRegExp(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function validateConfig(config) {
    if (!config || typeof config !== 'object') {
        throw new TypeError('rule config must be an object');
    }
    if (!config.code || typeof config.code !== 'string') {
        throw new TypeError('rule config requires a non-empty string "code"');
    }
    if (!config.template || typeof config.template !== 'string') {
        throw new TypeError('rule config requires a non-empty string "template"');
    }
    if (!config.template.includes(TOKEN_SEQ)) {
        throw new Error(`template of rule "${config.code}" must contain ${TOKEN_SEQ}`);
    }
    if (config.template.indexOf(TOKEN_YEAR4) !== config.template.lastIndexOf(TOKEN_YEAR4) ||
        config.template.indexOf(TOKEN_YEAR2) !== config.template.lastIndexOf(TOKEN_YEAR2)) {
        throw new Error(`template of rule "${config.code}" contains a duplicated year token`);
    }
    if (!Number.isInteger(config.seqDigits) || config.seqDigits < 1) {
        throw new TypeError(`rule "${config.code}" requires a positive integer "seqDigits"`);
    }
    const yearMode = config.yearMode || 'reset';
    if (!YEAR_MODES.has(yearMode)) {
        throw new Error(`rule "${config.code}" has invalid yearMode "${yearMode}"`);
    }
    const hasYearToken = config.template.includes(TOKEN_YEAR4) ||
        config.template.includes(TOKEN_YEAR2);
    if (yearMode === 'reset' && !hasYearToken) {
        throw new Error(
            `rule "${config.code}" uses yearMode "reset" but its template has no year token; ` +
            'yearly reset would produce identical numbers across years'
        );
    }
    if (config.startSeq !== undefined &&
        (!Number.isInteger(config.startSeq) || config.startSeq < 1)) {
        throw new TypeError(`rule "${config.code}" requires "startSeq" to be a positive integer`);
    }
    return {
        code: config.code,
        template: config.template,
        seqDigits: config.seqDigits,
        yearMode,
        startSeq: config.startSeq || 1,
        hasYearToken
    };
}

function padSeq(seq, width) {
    const text = String(seq);
    if (text.length >= width) {
        return text;
    }
    return '0'.repeat(width - text.length) + text;
}

function formatNumber(config, year, seq) {
    return config.template
        .split(TOKEN_YEAR4).join(String(year))
        .split(TOKEN_YEAR2).join(String(year % 100).padStart(2, '0'))
        .split(TOKEN_SEQ).join(padSeq(seq, config.seqDigits));
}

function buildMatcher(config) {
    let groupIndex = 0;
    let pattern = '^';
    let cursor = 0;
    const tokens = [
        [TOKEN_YEAR4, 'year4'],
        [TOKEN_YEAR2, 'year2'],
        [TOKEN_SEQ, 'seq']
    ];
    const found = {};
    while (cursor < config.template.length) {
        let hit = null;
        for (const [token, name] of tokens) {
            const index = config.template.indexOf(token, cursor);
            if (index !== -1 && (hit === null || index < hit.index)) {
                hit = { token, name, index };
            }
        }
        if (!hit) {
            pattern += escapeRegExp(config.template.slice(cursor));
            break;
        }
        pattern += escapeRegExp(config.template.slice(cursor, hit.index));
        groupIndex += 1;
        pattern += `(\\d${hit.name === 'seq' ? '+' : '{1,4}'})`;
        found[hit.name] = groupIndex;
        cursor = hit.index + hit.token.length;
    }
    pattern += '$';
    return { regex: new RegExp(pattern), groups: found };
}

function parseNumber(number, ruleVersions) {
    if (typeof number !== 'string' || number.length === 0) {
        return null;
    }
    const matches = [];
    for (const version of ruleVersions) {
        const { regex, groups } = version.matcher;
        const result = regex.exec(number);
        if (!result) {
            continue;
        }
        let year = null;
        if (groups.year4) {
            year = Number(result[groups.year4]);
        } else if (groups.year2) {
            year = 2000 + Number(result[groups.year2]);
        }
        matches.push({
            ruleCode: version.code,
            version: version.version,
            yearMode: version.config.yearMode,
            year,
            seq: Number(result[groups.seq]),
            fullNumber: number
        });
    }
    if (matches.length === 0) {
        return null;
    }
    return Object.assign({ candidates: matches }, matches[0]);
}

module.exports = {
    TOKEN_YEAR4,
    TOKEN_YEAR2,
    TOKEN_SEQ,
    validateConfig,
    formatNumber,
    buildMatcher,
    parseNumber
};
