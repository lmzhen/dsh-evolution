import assert from 'node:assert/strict'
import test from 'node:test'
import { policyConfigFromLegacyConfig } from '../../src/change/legacy-config.ts'
import { DEFAULT_POLICY } from '../../src/change/policy.ts'

test('legacy config bridge maps configured values and preserves defaults', () => {
  assert.deepEqual(policyConfigFromLegacyConfig(), DEFAULT_POLICY)
  const values: Record<string, unknown> = {
    'memory.memoryChars': 1234,
    'memory.userChars': 456,
    'memory.addDatePrefix': true,
    'skill-authoring.skillContentChars': 9999,
    'skill-authoring.maxSkillFileBytes': 100,
    'skill-authoring.maxSkillNameLength': 12,
    'skill-authoring.maxDescriptionLength': 34,
    'review.analyzers.threat.enabled': false,
    'review.analyzers.threat.maxScanChars': 77,
    'review.analyzers.threat.threatExemptLabels': ['label-a', 3],
    'curator.protectedSkillNames': ['keep-me'],
    'evolution-approval.pendingTtlMs': 3000,
    'skill-authoring.skillWriteConfirm': 'timeout',
    'skill-authoring.skillWriteConfirmTimeoutSeconds': 5,
  }
  const config = policyConfigFromLegacyConfig({ get: <T,>(key: string) => values[key] as T | undefined })
  assert.equal(config.memory.memoryChars, 1234)
  assert.equal(config.memory.userChars, 456)
  assert.equal(config.memory.addDatePrefix, true)
  assert.equal(config.write.skillContentChars, 9999)
  assert.equal(config.write.maxSkillFileBytes, 100)
  assert.equal(config.write.maxSkillNameLength, 12)
  assert.equal(config.write.maxSkillDescriptionChars, 34)
  assert.equal(config.threat.enabled, false)
  assert.equal(config.threat.maxScanChars, 77)
  assert.deepEqual(config.threat.exemptLabels, ['label-a'])
  assert.deepEqual(config.protectedSkillNames, ['keep-me'])
  assert.equal(config.proposalTtlMs, 3000)
  assert.deepEqual(config.confirm, { mode: 'ask', timeoutMs: 5000 })
})
