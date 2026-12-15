import assert from 'node:assert/strict'
import test from 'node:test'
import { createConfigPort } from '../../src/domain/policy/ports.ts'
import { readThreatSettings } from '../../src/domain/skills/write-shared.ts'

test('threat settings: review.analyzers.threat.* wins; review.threat.* PARAM_CATALOG targets are honored as fallback', () => {
  assert.deepEqual(readThreatSettings(createConfigPort({})), { enabled: true, maxScanChars: 65_536, exemptLabels: [] })
  // PARAM_CATALOG maps old evolution-threat.enabled/maxScanChars to review.threat.* — runtime must honor these keys.
  assert.deepEqual(readThreatSettings(createConfigPort({ 'review.threat.enabled': false, 'review.threat.maxScanChars': 1234, 'review.threat.threatExemptLabels': ['x'] })), {
    enabled: false,
    maxScanChars: 1234,
    exemptLabels: ['x'],
  })
  // The review.analyzers.threat.* spellings are primary; aliases are only a fallback.
  assert.deepEqual(readThreatSettings(createConfigPort({
    'review.analyzers.threat.enabled': true,
    'review.analyzers.threat.maxScanChars': 999,
    'review.analyzers.threat.threatExemptLabels': ['a'],
    'review.threat.enabled': false,
    'review.threat.maxScanChars': 1,
    'review.threat.threatExemptLabels': ['b'],
  })), { enabled: true, maxScanChars: 999, exemptLabels: ['a'] })
})
