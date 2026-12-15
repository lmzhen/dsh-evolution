import assert from 'node:assert/strict'
import test from 'node:test'
import {
  bodyOf,
  checkTargetContentPreserved,
  missingTargetOnly,
  normalizeContentText,
  targetOnlyBlocks,
} from '../../src/domain/merge/target-content.ts'

const TARGET = `---
name: deploy-service
description: "skill deploy-service"
---

# Deploy Service

Umbrella for deploying and rolling back repository services.

## Shared pipeline

Both children follow references/deploy-common.md.

## Target-only: rollout freeze

Never deploy on Fridays without an approved change ticket.

## Rollback

1. Run docker compose down.
2. Restore the previous image tag.
`

const ALPHA = `---
name: deploy-alpha
description: "skill deploy-alpha"
---

# Deploy Alpha

Part of the deploy-service umbrella.

## Rollback

Run docker compose down alpha and restore the previous image.
`

const BETA = `---
name: deploy-beta
description: "skill deploy-beta"
---

# Deploy Beta

Part of the deploy-service umbrella.

## Steps

Build the beta image.
`

const DRAFT_WITH_TARGET_ONLY = `---
name: deploy-service
description: "merged deploy family"
---

# Deploy Service

Umbrella for deploying and rolling back repository services.

## Shared pipeline

Both children follow references/deploy-common.md.

## Target-only: rollout freeze

Never deploy on Fridays without an approved change ticket.

## Rollback

1. Run docker compose down.
2. Restore the previous image tag.
3. See references/alpha-runbook.md and references/beta-runbook.md.
`

test('target-only blocks are the target-exclusive headings/paragraphs; shared headings and the H1 title are not required', () => {
  const blocks = targetOnlyBlocks(TARGET, [ALPHA, BETA])
  const normalized = blocks.map((block) => block.normalized)
  assert.deepEqual(blocks.map((block) => block.kind), ['paragraph', 'heading', 'paragraph', 'heading', 'paragraph', 'paragraph'])
  // H1 title is excluded; shared "## Rollback" (also in alpha) is not target-only.
  assert.equal(normalized.some((text) => text === '# deploy service'), false)
  assert.equal(normalized.some((text) => text === '## rollback'), false)
  assert.equal(normalized.includes('## target-only: rollout freeze'), true)
  assert.equal(normalized.includes('never deploy on fridays without an approved change ticket.'), true)
  assert.equal(normalized.includes('## shared pipeline'), true)
  assert.equal(normalized.includes('both children follow references/deploy-common.md.'), true)
  assert.equal(normalized.includes('umbrella for deploying and rolling back repository services.'), true)
  assert.equal(normalized.includes('1. run docker compose down. 2. restore the previous image tag.'), true)
  // Order is document order; each block carries display text plus normalized text.
  assert.equal(blocks[0]?.text, 'Umbrella for deploying and rolling back repository services.')
  assert.equal(blocks[1]?.text, '## Shared pipeline')
})

test('normalization: whitespace/case reflow still counts as preserved; reworded or dropped content is TARGET_CONTENT_LOST', () => {
  assert.equal(normalizeContentText('  Never   deploy\n on FRIDAYS\t'), 'never deploy on fridays')
  assert.equal(bodyOf(TARGET).trim().startsWith('# Deploy Service'), true)
  assert.equal(bodyOf('no frontmatter here').trim(), 'no frontmatter here')
  const blocks = targetOnlyBlocks(TARGET, [ALPHA, BETA])
  // preserved (exact)
  assert.deepEqual(missingTargetOnly(blocks, DRAFT_WITH_TARGET_ONLY), [])
  // preserved when the target-only paragraph is reflowed differently
  const reflowed = DRAFT_WITH_TARGET_ONLY.replace('Never deploy on Fridays without an approved change ticket.', 'Never deploy on Fridays\nwithout an approved change ticket.')
  assert.deepEqual(missingTargetOnly(blocks, reflowed), [])
  // dropped heading + paragraph -> both missing, code TARGET_CONTENT_LOST
  const dropped = DRAFT_WITH_TARGET_ONLY.replace('## Target-only: rollout freeze\n\nNever deploy on Fridays without an approved change ticket.\n\n', '')
  const lost = checkTargetContentPreserved({ targetContent: TARGET, sourceContents: [ALPHA, BETA], draftContent: dropped })
  assert.equal(lost.ok, false)
  assert.equal(!lost.ok ? lost.code : null, 'TARGET_CONTENT_LOST')
  const missingNorm = (lost.ok ? [] : lost.missing).map((block) => block.normalized)
  assert.deepEqual(missingNorm, ['## target-only: rollout freeze', 'never deploy on fridays without an approved change ticket.'])
  // reworded paragraph -> only the paragraph is missing
  const reworded = DRAFT_WITH_TARGET_ONLY.replace('Never deploy on Fridays without an approved change ticket.', 'Deploy on Fridays when convenient.')
  const lostParagraph = checkTargetContentPreserved({ targetContent: TARGET, sourceContents: [ALPHA, BETA], draftContent: reworded })
  assert.equal(lostParagraph.ok, false)
  assert.deepEqual((lostParagraph.ok ? [] : lostParagraph.missing).map((block) => block.kind), ['paragraph'])
  // untouched target (no merge yet) preserves everything
  assert.equal(checkTargetContentPreserved({ targetContent: TARGET, sourceContents: [ALPHA, BETA], draftContent: TARGET }).ok, true)
})

test('target-only is relative to the merge partners: content present in a partner is not required; when target is one of the pair only the other partner counts', () => {
  // If a partner already contains the rollout-freeze paragraph, it is no longer "target-only".
  const betaWithRule = `${BETA}\nNever deploy on Fridays without an approved change ticket.\n`
  const blocks = targetOnlyBlocks(TARGET, [ALPHA, BETA, betaWithRule])
  assert.equal(blocks.some((block) => block.normalized === 'never deploy on fridays without an approved change ticket.'), false)
  // Target in pair (target=deploy-service, other=deploy-alpha): alpha's "## Rollback" makes target's Rollback shared;
  // beta's unique content is irrelevant because beta is not a merge partner here.
  const targetInPair = targetOnlyBlocks(TARGET, [ALPHA])
  assert.equal(targetInPair.some((block) => block.normalized === '## rollback'), false)
  assert.equal(targetInPair.some((block) => block.kind === 'paragraph' && block.normalized === '1. run docker compose down. 2. restore the previous image tag.'), true)
})

test('code fences become one target-only block; duplicate target blocks are reported once', () => {
  const target = `---\nname: x\ndescription: "x"\n---\n\n# X\n\n## Runbook\n\n\`\`\`bash\ndocker compose down\n\`\`\`\n\n## Runbook\n\n\`\`\`bash\ndocker compose down\n\`\`\`\n`
  const blocks = targetOnlyBlocks(target, [])
  assert.equal(blocks.length, 2, 'heading + fenced code; the repeated pair is de-duplicated')
  assert.deepEqual(blocks.map((block) => block.kind), ['heading', 'code'])
  assert.equal(blocks[1]?.text, '```bash\ndocker compose down\n```')
  assert.equal(missingTargetOnly(blocks, target).length, 0)
  const broken = target.replaceAll('docker compose down', 'docker compose up')
  assert.equal(targetOnlyBlocks(target, []).length, 2)
  assert.equal(missingTargetOnly(blocks, broken).length, 1, 'changed code block loses the original target-only code')
})
