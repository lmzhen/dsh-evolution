// C1 capability contract: entries mirror bundle rows; generated inject is the runtime form.
export default {
  name: 'skill-discovery',
  entries: {
    'evolution-skill-catalog': {
      requires: ['evolutionActivationReady', 'evolutionIo', 'skills'],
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
      requires: ['evolutionIo', 'skills', 'tools', 'workingDirectory'],
      optional: {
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
      requires: ['evolutionActivationReady', 'evolutionIo'],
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
