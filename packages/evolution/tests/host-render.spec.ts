import { describe, expect, it } from 'vitest'
import { renderCommandResult } from '../src/host/render.ts'

describe('command result render', () => {
  it('renders empty/list status in en and zh', () => {
    expect(renderCommandResult('skills.list', { skills: [] }, 'en')).toBe('No skills.')
    expect(renderCommandResult('skills.list', { skills: [] }, 'zh')).toBe('暂无技能。')
    expect(renderCommandResult('merge.status', { latest: null, runs: [] }, 'zh')).toBe('暂无合并运行。\n运行数：0')
    expect(renderCommandResult('skills.list', { skills: [{ name: 'alpha', description: 'A', revision: 2 }] }, 'en'))
      .toBe('alpha (rev 2) — A')
  })
})
