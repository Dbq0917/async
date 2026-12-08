import partitionCore from './internal/partition.js'
import awaitify from './internal/awaitify.js'

/**
 * Splits a collection into two ordered groups without a concurrency cap: every
 * judge is started as soon as possible and results are committed in source
 * order, so both `passed` and `rejected` preserve the original ordering even
 * when judgments complete out of order.
 *
 * For a bounded concurrency limit and the bounded pull window, use
 * {@link module:Collections.partitionLimit}; use
 * {@link module:Collections.partitionSeries} for serial execution.
 *
 * If any judge fails, the whole batch is aborted and the callback receives
 * that error; no partial result is delivered.
 *
 * @name partition
 * @static
 * @memberOf module:Collections
 * @method
 * @category Collection
 * @param {Array|Iterable|AsyncIterable|Object} coll - A collection to iterate over.
 * @param {Function} iteratee - An asynchronous truth test applied to each item in
 *        `coll`. Invoked with `(item, callback)`.
 * @param {Function} [callback] - Called with `(err, results)`, where `results` is
 *        `[passed, rejected]` and each array is in source order.
 * @returns {Promise} A promise resolving to `[passed, rejected]` when no callback is passed.
 */
function partition (coll, iteratee, callback) {
    return partitionCore(coll, Infinity, iteratee, callback)
}

export default awaitify(partition, 3)
