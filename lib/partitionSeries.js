import partition from './internal/partition.js'
import awaitify from './internal/awaitify.js'

/**
 * The same as {@link module:Collections.partitionLimit} but runs exactly one
 * judge at a time, forcing strict serial evaluation while still preserving
 * source order in both resulting groups.
 *
 * @name partitionSeries
 * @static
 * @memberOf module:Collections
 * @method
 * @category Collection
 * @param {Array|Iterable|AsyncIterable|Object} coll - A collection to iterate over.
 * @param {Function} iteratee - An asynchronous truth test applied to each item in
 *        `coll`. Invoked with `(item, callback)`.
 * @param {Function} [callback] - Called with `(err, [passed, rejected])`.
 * @returns {Promise} A promise resolving to `[passed, rejected]` when no callback is passed.
 */
function partitionSeries (coll, iteratee, callback) {
    return partition(coll, 1, iteratee, callback)
}

export default awaitify(partitionSeries, 3)
