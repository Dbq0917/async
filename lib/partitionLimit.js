import partition from './internal/partition.js'
import awaitify from './internal/awaitify.js'

/**
 * Splits a collection into two ordered groups with a bounded amount of
 * concurrency. Each item is passed to an asynchronous truth test; items for
 * which the iteratee returns a truthy value land in the first array
 * (`passed`) and the rest land in the second array (`rejected`).
 *
 * Both groups preserve the order of the original collection independently:
 * judgments may finish out of order, but results are committed in source
 * order before being appended to either group.
 *
 * At most `limit` iteratee calls are running at any moment. The source is
 * pulled lazily through a sliding window of at most `limit * 2` items that
 * have been pulled but not yet committed, so memory stays bounded by the
 * limit instead of growing with the collection size. Passing `1` forces
 * fully serial execution.
 *
 * If any iteratee (or source pull) returns an error or throws, the whole
 * batch is aborted and the callback receives that error; no partial
 * `[passed, rejected]` result is returned.
 *
 * @name partitionLimit
 * @static
 * @memberOf module:Collections
 * @method
 * @category Collection
 * @param {Array|Iterable|AsyncIterable|Object} coll - A collection to iterate over.
 * @param {number} limit - The maximum number of async judge operations running at a time.
 *        Use `1` to force serial execution.
 * @param {Function} iteratee - An asynchronous truth test applied to each item in
 *        `coll`. Invoked with `(item, callback)`; call `callback(err, truthValue)`
 *        once the judgment completes.
 * @param {Function} [callback] - Called after every judgment has been committed, or
 *        as soon as any judgment fails. Invoked with `(err, results)`, where
 *        `results` is `[passed, rejected]` and each array is in source order.
 * @returns {Promise} A promise resolving to `[passed, rejected]` when no callback is passed.
 * @example
 *
 * import partitionLimit from 'async/partitionLimit'
 *
 * const [accepted, returned] = await partitionLimit(records, 8, async (record) => {
 *   return await validateRecord(record)
 * })
 */
function partitionLimit (coll, limit, iteratee, callback) {
    return partition(coll, limit, iteratee, callback)
}

export default awaitify(partitionLimit, 4)
