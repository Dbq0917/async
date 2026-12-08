var async = require('../lib');
var {expect} = require('chai');

function tick (ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('partitionLimit', function () {
    this.timeout(15000);

    it('partitions items into ordered passed and rejected groups', (done) => {
        async.partitionLimit([1, 2, 3, 4, 5], 2, (item, callback) => {
            callback(null, item % 2 === 0);
        }, (err, result) => {
            expect(err).to.equal(null);
            expect(result).to.be.an('array').with.length(2);
            expect(result[0]).to.eql([2, 4]);
            expect(result[1]).to.eql([1, 3, 5]);
            done();
        });
    });

    it('returns a promise resolving to [passed, rejected]', async () => {
        const result = await async.partitionLimit([1, 2, 3, 4], 2, async (item) => {
            return item > 2;
        });
        expect(result).to.eql([[3, 4], [1, 2]]);
        expect(async.partitionLimit([1], 1, () => {})).to.be.an.instanceOf(Promise);
    });

    it('keeps source order in both groups when judgments finish out of order', (done) => {
        const source = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120];
        async.partitionLimit(source, 3, (item, callback) => {
            const index = source.indexOf(item);
            setTimeout(() => callback(null, item % 40 === 0), (source.length - index) * 2);
        }, (err, result) => {
            expect(err).to.equal(null);
            expect(result[0]).to.eql([40, 80, 120]);
            expect(result[1]).to.eql([10, 20, 30, 50, 60, 70, 90, 100, 110]);
            done();
        });
    });

    it('never runs more judges than the limit, even by one', (done) => {
        const limit = 4;
        const count = 200;
        let active = 0;
        let maxActive = 0;
        async.partitionLimit(Array.from({length: count}, (_, index) => index), limit, (item, callback) => {
            active += 1;
            maxActive = Math.max(maxActive, active);
            setTimeout(() => {
                active -= 1;
                callback(null, item % 3 === 0);
            }, Math.random() * 6);
        }, (err, result) => {
            expect(err).to.equal(null);
            expect(maxActive).to.equal(limit);
            expect(maxActive).to.be.at.most(limit);
            expect(active).to.equal(0);
            expect(result[0].length + result[1].length).to.equal(count);
            for (let i = 0; i < result[0].length; i++) {
                expect(result[0][i] % 3).to.equal(0);
            }
            done();
        });
    });

    it('fills the whole limit with concurrent judges', async () => {
        const limit = 3;
        let active = 0;
        let maxActive = 0;
        let release;
        const gate = new Promise((resolve) => {
            release = resolve;
        });
        const run = async.partitionLimit([1, 2, 3, 4, 5, 6], limit, (item, callback) => {
            active += 1;
            maxActive = Math.max(maxActive, active);
            gate.then(() => {
                active -= 1;
                callback(null, item % 2 === 0);
            });
        });

        expect(maxActive).to.equal(limit);
        expect(active).to.equal(limit);

        release();
        const [passed, rejected] = await run;
        expect(maxActive).to.be.at.most(limit);
        expect(active).to.equal(0);
        expect(passed).to.eql([2, 4, 6]);
        expect(rejected).to.eql([1, 3, 5]);
    });

    it('forces serial execution with limit 1 and starts items in source order', (done) => {
        const source = [1, 2, 3, 4, 5, 6, 7, 8];
        const started = [];
        let active = 0;
        let maxActive = 0;
        async.partitionLimit(source, 1, (item, callback) => {
            started.push(item);
            active += 1;
            maxActive = Math.max(maxActive, active);
            setImmediate(() => {
                active -= 1;
                callback(null, item % 2 === 0);
            });
        }, (err, result) => {
            expect(err).to.equal(null);
            expect(started).to.eql(source);
            expect(maxActive).to.equal(1);
            expect(result[0]).to.eql([2, 4, 6, 8]);
            expect(result[1]).to.eql([1, 3, 5, 7]);
            done();
        });
    });

    it('never holds more than 2 * limit pulled-but-uncommitted items', async () => {
        const limit = 3;
        const sourceSize = 40;
        let pulls = 0;
        function* source () {
            for (let i = 0; i < sourceSize; i++) {
                pulls += 1;
                yield i;
            }
        }
        let release;
        const gate = new Promise((resolve) => {
            release = resolve;
        });
        const run = async.partitionLimit(source(), limit, (item, callback) => {
            gate.then(() => callback(null, true));
        });

        await tick(10);
        expect(pulls).to.equal(limit * 2);
        expect(pulls).to.be.below(sourceSize);

        release();
        const [passed] = await run;
        expect(passed.length).to.equal(sourceSize);
        expect(pulls).to.equal(sourceSize);
    });

    it('aborts the whole batch when a judge calls back with an error', (done) => {
        let finalCalls = 0;
        async.partitionLimit([1, 2, 3, 4], 2, (item, callback) => {
            if (item === 3) {
                return callback(new Error('judge failed at 3'));
            }
            setImmediate(() => callback(null, true));
        }, (err, result) => {
            finalCalls += 1;
            try {
                expect(finalCalls).to.equal(1);
                expect(err).to.be.an('error');
                expect(err.message).to.equal('judge failed at 3');
                expect(result).to.equal(undefined);
                done();
            } catch (assertionError) {
                done(assertionError);
            }
        });
    });

    it('aborts the whole batch when a judge throws synchronously', (done) => {
        async.partitionLimit([1, 2, 3], 2, (item, callback) => {
            if (item === 2) {
                throw new Error('thrown judge failure');
            }
            callback(null, true);
        }, (err, result) => {
            expect(err).to.be.an('error');
            expect(err.message).to.equal('thrown judge failure');
            expect(result).to.equal(undefined);
            done();
        });
    });

    it('rejects the promise with the judge error instead of partial groups', async () => {
        try {
            await async.partitionLimit([1, 2, 3], 2, async (item) => {
                if (item === 2) {
                    throw new Error('async judge failure');
                }
                return true;
            });
            throw new Error('expected partitionLimit to reject');
        } catch (err) {
            expect(err).to.be.an('error');
            expect(err.message).to.equal('async judge failure');
        }
    });

    it('supports object collections in key order', (done) => {
        async.partitionLimit({a: 1, b: 2, c: 3, d: 4}, 2, (value, callback) => {
            callback(null, value % 2 === 0);
        }, (err, result) => {
            expect(err).to.equal(null);
            expect(result[0]).to.eql([2, 4]);
            expect(result[1]).to.eql([1, 3]);
            done();
        });
    });

    it('supports synchronous iterable sources', (done) => {
        const source = new Set([1, 2, 3, 4, 5]);
        async.partitionLimit(source, 2, (item, callback) => {
            callback(null, item > 2);
        }, (err, result) => {
            expect(err).to.equal(null);
            expect(result[0]).to.eql([3, 4, 5]);
            expect(result[1]).to.eql([1, 2]);
            done();
        });
    });

    it('supports async generator sources with ordered results', async () => {
        async function* source () {
            for (let i = 0; i < 10; i += 1) {
                await Promise.resolve();
                yield {id: i};
            }
        }
        const [passed, rejected] = await async.partitionLimit(source(), 3, (record, callback) => {
            setTimeout(() => callback(null, record.id % 2 === 0), (10 - record.id) * 2);
        });
        expect(passed.map((record) => record.id)).to.eql([0, 2, 4, 6, 8]);
        expect(rejected.map((record) => record.id)).to.eql([1, 3, 5, 7, 9]);
    });

    it('handles empty and null sources with empty groups', (done) => {
        async.partitionLimit([], 4, (item, callback) => callback(null, true), (err, result) => {
            expect(err).to.equal(null);
            expect(result).to.eql([[], []]);
            async.partitionLimit(null, 4, (item, callback) => callback(null, true), (err2, result2) => {
                expect(err2).to.equal(null);
                expect(result2).to.eql([[], []]);
                done();
            });
        });
    });

    it('throws a RangeError for an invalid concurrency limit', () => {
        expect(() => async.partitionLimit([1], 0, () => {}, () => {})).to.throw(RangeError);
        expect(() => async.partitionLimit([1], -3, () => {}, () => {})).to.throw(RangeError);
    });

    it('processes 50,000 records with the cap intact and exact per-group order', async () => {
        const total = 50000;
        const limit = 8;
        const source = Array.from({length: total}, (_, index) => index);
        let active = 0;
        let maxActive = 0;

        const startedAt = Date.now();
        const [passed, rejected] = await async.partitionLimit(source, limit, async (item) => {
            active += 1;
            maxActive = Math.max(maxActive, active);
            await Promise.resolve();
            active -= 1;
            return item % 7 === 0;
        });
        const elapsed = Date.now() - startedAt;

        expect(maxActive).to.be.at.most(limit);
        expect(passed.length + rejected.length).to.equal(total);
        expect(elapsed).to.be.below(10000);

        let passCursor = 0;
        let rejectCursor = 0;
        for (let index = 0; index < total; index += 1) {
            if (index % 7 === 0) {
                expect(passed[passCursor]).to.equal(index);
                passCursor += 1;
            } else {
                expect(rejected[rejectCursor]).to.equal(index);
                rejectCursor += 1;
            }
        }
        expect(passCursor).to.equal(passed.length);
        expect(rejectCursor).to.equal(rejected.length);
    });
});

describe('partition family', function () {
    this.timeout(15000);

    it('partition runs without a cap but keeps both groups ordered', (done) => {
        const source = [1, 2, 3, 4, 5];
        async.partition(source, (item, callback) => {
            setTimeout(() => callback(null, item % 2 === 0), (6 - item) * 3);
        }, (err, result) => {
            expect(err).to.equal(null);
            expect(result[0]).to.eql([2, 4]);
            expect(result[1]).to.eql([1, 3, 5]);
            done();
        });
    });

    it('partitionSeries is the serial counterpart of partitionLimit', async () => {
        const started = [];
        const [passed, rejected] = await async.partitionSeries([10, 20, 30], (item, callback) => {
            started.push(item);
            setTimeout(() => callback(null, item >= 20), 5);
        });
        expect(started).to.eql([10, 20, 30]);
        expect(passed).to.eql([20, 30]);
        expect(rejected).to.eql([10]);
    });

    it('exposes all three methods on the async entry point', () => {
        expect(async.partition).to.be.a('function');
        expect(async.partitionLimit).to.be.a('function');
        expect(async.partitionSeries).to.be.a('function');
    });
});
