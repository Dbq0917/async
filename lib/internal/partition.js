import once from './once.js'
import iterator from './iterator.js'
import wrapAsync, {isAsyncIterable} from './wrapAsync.js'

function isPromiseLike (value) {
    return value !== null && typeof value === 'object' && typeof value.then === 'function'
}

function createPuller (coll) {
    if (isAsyncIterable(coll)) {
        var asyncIterator = coll[Symbol.asyncIterator]()
        var asyncIndex = -1
        return function pullAsync () {
            return asyncIterator.next().then((item) => {
                if (item.done) {
                    return null
                }
                asyncIndex += 1
                return {value: item.value, key: asyncIndex}
            })
        }
    }
    var nextElem = iterator(coll)
    return function pullSync () {
        return nextElem()
    }
}

// Splits coll into two groups while preserving source order inside each group.
// The sliding window holds at most limit * 2 pulled-but-not-committed items:
// limit running judgments plus at most limit finished results waiting for
// their turn to be committed in source order. The source is pulled lazily and
// is never materialized up front. Any judge or pull error aborts the whole
// run: the final callback receives the error once and no tuple is delivered.
export default function partition (coll, limit, iteratee, callback) {
    callback = once(callback)

    var concurrency = Number(limit)
    var unbounded = limit === Infinity || concurrency === Infinity
    if (!unbounded && (!Number.isFinite(concurrency) || concurrency < 1)) {
        throw new RangeError('concurrency limit must be a positive integer')
    }
    var maxRunning = unbounded ? Infinity : Math.floor(concurrency)
    var windowCap = unbounded ? Infinity : maxRunning * 2

    if (coll === null || coll === undefined) {
        return callback(null, [[], []])
    }

    iteratee = wrapAsync(iteratee)
    var pull = createPuller(coll)

    var passed = []
    var rejected = []
    var pendingItems = new Map()
    var verdicts = new Map()
    var readyQueue = []

    var nextSequence = 0
    var commitSequence = 0
    var running = 0
    var outstanding = 0
    var pulling = false
    var sourceDone = false
    var failed = false
    var finished = false
    var looping = false

    function fail (err) {
        if (failed || finished) return
        failed = true
        callback(err)
    }

    function commitReady () {
        while (verdicts.has(commitSequence)) {
            var verdict = verdicts.get(commitSequence)
            var item = pendingItems.get(commitSequence)
            verdicts.delete(commitSequence)
            pendingItems.delete(commitSequence)
            if (verdict) {
                passed.push(item)
            } else {
                rejected.push(item)
            }
            outstanding -= 1
            commitSequence += 1
        }
    }

    function finishIfDone () {
        if (failed || finished) return
        if (sourceDone && !pulling && running === 0 &&
            readyQueue.length === 0 && outstanding === 0) {
            finished = true
            callback(null, [passed, rejected])
        }
    }

    function settle (entry, err, verdict) {
        if (entry.settled) return
        entry.settled = true
        running -= 1
        if (failed) return
        if (err) {
            fail(err)
            return
        }
        verdicts.set(entry.sequence, !!verdict)
        commitReady()
        finishIfDone()
        pump()
    }

    function startJudge (entry) {
        running += 1
        try {
            iteratee(entry.item, (err, verdict) => {
                settle(entry, err, verdict)
            })
        } catch (err) {
            settle(entry, err)
        }
    }

    function admit (elem) {
        if (failed) {
            outstanding -= 1
            return
        }
        if (elem === null) {
            outstanding -= 1
            sourceDone = true
            finishIfDone()
            return
        }
        var sequence = nextSequence
        nextSequence += 1
        pendingItems.set(sequence, elem.value)
        readyQueue.push({sequence, item: elem.value, settled: false})
    }

    function onPulled (elem) {
        pulling = false
        admit(elem)
        pump()
    }

    function onPullError (err) {
        pulling = false
        outstanding -= 1
        fail(err)
    }

    function pump () {
        if (failed || finished || looping) return
        looping = true
        try {
            for (;;) {
                if (failed || finished) break

                while (running < maxRunning && readyQueue.length > 0) {
                    var entry = readyQueue.shift()
                    startJudge(entry)
                    if (failed) break
                }
                if (failed) break

                if (pulling || sourceDone || outstanding >= windowCap) break

                outstanding += 1
                pulling = true
                var elem
                try {
                    elem = pull()
                } catch (err) {
                    pulling = false
                    outstanding -= 1
                    fail(err)
                    break
                }

                if (isPromiseLike(elem)) {
                    elem.then(onPulled, onPullError)
                    break
                }

                pulling = false
                admit(elem)
            }
        } finally {
            looping = false
        }
    }

    pump()
}
