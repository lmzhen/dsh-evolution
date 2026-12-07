/** Merge state vocabulary shared by the row types and the queue projection. */
export type MergeState = 'verify' | 'pending' | 'approved' | 'fuse' | 'skipped'

export type MergeQueue = 'verify' | 'pending' | 'fuse' | 'skipped'

export { queueOf } from '../contracts.ts'
