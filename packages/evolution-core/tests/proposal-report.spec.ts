// @tier fast
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { nodeEvolutionIo, type ProposalView } from '@deepseek-ai/dsh-evolution-core'
import { readProposalReport, readProposalReports, writeProposalReport } from '@deepseek-ai/dsh-evolution-core/extract'

const PROPOSAL: ProposalView = {
  version: 1,
  id: 'extract-run-1-source',
  source: 'source',
  outcome: 'extract',
  parts: [],
  owner: { mode: 'covered', name: 'target', triggerCovers: true, outcomeCovers: true, reason: 'explicit' },
  warnings: [],
  provenance: { promptVersion: 'v1', runId: 'run-1', at: 1 },
  status: 'proposed',
}

it('reads one proposal by id', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-proposal-one-'))
  try {
    const io = nodeEvolutionIo()
    await writeProposalReport(io, PROPOSAL, dir)
    expect(await readProposalReport(io, PROPOSAL.id, dir)).toMatchObject({ id: PROPOSAL.id, source: 'source' })
    expect(await readProposalReport(io, 'missing', dir)).toBeNull()
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})

it('reads newest proposals by provenance time and skips corrupt reports before the limit', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-proposal-newest-'))
  try {
    const io = nodeEvolutionIo()
    await io.writeText(join(dir, 'extract-proposal-corrupt.json'), 'not json')
    const newer = { ...PROPOSAL, id: 'z-newer', provenance: { ...PROPOSAL.provenance, at: 5 } }
    const older = { ...PROPOSAL, id: 'a-older', provenance: { ...PROPOSAL.provenance, at: 1 } }
    await writeProposalReport(io, older, dir)
    await writeProposalReport(io, newer, dir)
    const rows = await readProposalReports(io, dir, 2)
    expect(rows.map(row => row.id)).toEqual(['z-newer', 'a-older'])
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})

it('writes and reads the newest proposal reports', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-proposal-report-'))
  try {
    const io = nodeEvolutionIo()
    await writeProposalReport(io, PROPOSAL, dir)
    const older = { ...PROPOSAL, id: 'extract-run-0-source', provenance: { ...PROPOSAL.provenance, runId: 'run-0', at: 0 } }
    await writeProposalReport(io, older, dir)
    const rows = await readProposalReports(io, dir)
    expect(rows.map(row => row.id)).toEqual(['extract-run-1-source', 'extract-run-0-source'])
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})


it('rejects a report whose envelope is valid but whose owner/parts are not', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-proposal-malformed-'))
  try {
    const io = nodeEvolutionIo()
    // A hand-edited or half-written report can pass the old shallow shape check while
    // omitting the nested fields apply dereferences. It must read as absent, not throw.
    const { parts: _parts, owner: _owner, ...envelope } = PROPOSAL
    await io.writeText(join(dir, 'extract-proposal-malformed.json'), JSON.stringify({ ...envelope, id: 'malformed' }))
    expect(await readProposalReport(io, 'malformed', dir)).toBeNull()
    expect(await readProposalReports(io, dir)).toEqual([])
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})
