// C1 capability contract: entries mirror bundle rows; generated inject is the runtime form.
export default {
  name: 'ui',
  entries: {
    'evolution-ui': {
      requires: [],
      optional: {
        'evolutionCurator': { policy: 'optional-degraded', reason: 'evolutionCurator is an optional probe in this row', severity: 'info' },
        'evolutionFeedback': { policy: 'optional-degraded', reason: 'evolutionFeedback is an optional probe in this row', severity: 'info' },
        'evolutionIo': { policy: 'optional-degraded', reason: 'evolutionIo is an optional probe in this row', severity: 'warning' },
        'skillUsage': { policy: 'optional-degraded', reason: 'skillUsage is an optional probe in this row', severity: 'info' },
      },
      provides: [],
      consumes: {
      },
      emits: [],
      clientSeats: [],
    },
  },
  clientEntries: {
    'src/client/index.ts': { requires: ['slots', 'locale', 'layout'], seats: [], optional: { configForms: { policy: 'optional-degraded', reason: 'history panel cast-form inject is late-bound', severity: 'warning' } } },
    'src/panels/history/client/index.ts': { requires: ['slots', 'locale'], seats: [], optional: { configForms: { policy: 'optional-degraded', reason: 'history filter UI is optional', severity: 'info' } } },
    'src/panels/settings/index.ts': { requires: ['slots', 'locale'], seats: [], optional: { 'remote.credentials': { policy: 'optional-degraded', reason: 'the settings page credential-remote section (optional client seat)', severity: 'info' } } },
  },
}
