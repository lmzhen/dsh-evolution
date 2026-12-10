// C1 capability contract: entries mirror bundle rows; generated inject is the runtime form.
export default {
  name: 'merge-ui',
  entries: {
    'evolution-merge-ui': {
      requires: [],
      optional: {
      },
      provides: [],
      consumes: {
      },
      emits: [],
      clientSeats: [],
    },
  },
  clientEntries: {
    'src/client/index.ts': { requires: ['slots', 'sessions', 'locale'], seats: [] },
  },
}
