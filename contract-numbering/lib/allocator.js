
function createSegmentAllocator(store, options) {
    const settings = Object.assign({
        segmentSize: 100,
        lowWatermark: 20
    }, options || {});
    const states = new Map();
    const chains = new Map();

    function stateKey(ruleCode, version, periodKey) {
        return `${ruleCode}#v${version}#${periodKey}`;
    }

    function getState(key) {
        let state = states.get(key);
        if (!state) {
            state = { cursor: 1, high: 0, pending: [], refilling: false };
            states.set(key, state);
        }
        return state;
    }

    async function refill(state, params) {
        if (state.refilling) {
            return;
        }
        state.refilling = true;
        try {
            const segment = await store.allocateSegment({
                ruleCode: params.ruleCode,
                version: params.version,
                periodKey: params.periodKey,
                size: settings.segmentSize
            });
            state.pending.push(segment);
        } finally {
            state.refilling = false;
        }
    }

    async function draw(key, params) {
        const state = getState(key);
        if (state.cursor > state.high) {
            if (state.pending.length === 0) {
                await refill(state, params);
            }
            const segment = state.pending.shift();
            state.cursor = segment.from;
            state.high = segment.to;
        }
        const seq = state.cursor;
        state.cursor += 1;
        const remaining = state.high - state.cursor + 1;
        if (remaining <= settings.lowWatermark &&
            state.pending.length === 0 &&
            !state.refilling) {
            refill(state, params).catch(() => undefined);
        }
        return seq;
    }

    return {
        nextSeq(ruleCode, version, periodKey) {
            const key = stateKey(ruleCode, version, periodKey);
            const params = { ruleCode, version, periodKey };
            const previous = chains.get(key) || Promise.resolve();
            const current = previous.then(() => draw(key, params));
            const swallow = current.catch(() => undefined);
            chains.set(key, swallow);
            return current;
        },

        async drain() {
            await Promise.all([...chains.values()]);
        }
    };
}

module.exports = { createSegmentAllocator };
