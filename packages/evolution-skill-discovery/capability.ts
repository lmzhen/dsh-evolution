// C1 capability contract: entries mirror bundle rows; generated inject is the runtime form.
export default {
  name: 'skill-discovery',
  entries: {
    'evolution-skill-root-migration': {
      requires: ['evolutionIo'],
      optional: {
      },
      provides: ['evolutionSkillRootReady'],
      consumes: {
      },
      emits: [],
      clientSeats: [],
    },
    'evolution-skill-catalog': {
      requires: ['evolutionActivationReady', 'evolutionIo', 'evolutionSkillRootReady', 'skills'],
      optional: {
      },
      provides: [],
      consumes: {
        'evolution/skill-mutated': { mode: 'emit', policy: 'advisory' },
        'evolution/skills-refresh': { mode: 'emit', policy: 'advisory' },
      },
      emits: [],
      clientSeats: [],
    },
    'evolution-skill-discovery': {
      requires: ['evolutionIo', 'evolutionSkillRootReady', 'skills', 'tools', 'workingDirectory'],
      optional: {
        'evolutionLlm': { policy: 'optional-degraded', reason: 'discovery summarization uses the family LLM runtime when mounted', severity: 'info' },
        'evolutionProjections': { policy: 'optional-degraded', reason: 'the pure readers fall back when the projection runtime is absent', severity: 'info' },
      },
      provides: [],
      consumes: {
        'agent/created': { mode: 'serial', policy: 'advisory' },
        'agent/pre-step': { mode: 'waterfall', policy: 'advisory' },
        'evolution/skill-mutated': { mode: 'emit', policy: 'advisory' },
      },
      emits: [],
      clientSeats: [],
      plugins: {
        'evolution-skill-discovery/domain': { requires: ['evolutionActivationReady'] },
      },
    },
    'skill-usage': {
      requires: ['evolutionActivationReady', 'evolutionIo', 'evolutionSkillRootReady'],
      optional: {
      },
      provides: ['skillUsage'],
      consumes: {
        'session/event': { mode: 'emit', policy: 'advisory' },
      },
      emits: [],
      clientSeats: [],
    },
  },
}
