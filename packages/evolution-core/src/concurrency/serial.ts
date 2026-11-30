/**
 * The family's only process-local serial task queue.
 *
 * Each task starts only after the previous one settles (success or failure), so
 * read-modify-write sequences that share one file never interleave inside this
 * process. Cross-process exclusion is the HomeFence, entered BEFORE this queue.
 * @module @deepseek-ai/dsh-evolution-core/concurrency/serial
 */
export function makeSerialQueue(): <T>(task: () => Promise<T>) => Promise<T> {
  let chain: Promise<unknown> = Promise.resolve()
  return (task) => {
    const run = chain.then(task, task)
    chain = run.then(() => undefined, () => undefined)
    return run
  }
}
