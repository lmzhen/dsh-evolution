// C1 capability contract: entries mirror bundle rows; generated inject is the runtime form.
export default {
  name: 'platform',
  entries: {
    'evolution-platform': {
      requires: [],
      optional: {
        'agentDefaultModel': { policy: 'optional-degraded', reason: 'agentDefaultModel is an optional probe in this row', severity: 'info' },
        'agentPresets': { policy: 'optional-degraded', reason: 'agentPresets is an optional probe in this row', severity: 'info' },
        'agents': { policy: 'optional-degraded', reason: 'agents is an optional probe in this row', severity: 'info' },
        'commands': { policy: 'optional-degraded', reason: 'commands is an optional probe in this row', severity: 'info' },
        'configEditor': { policy: 'optional-degraded', reason: 'configEditor is an optional probe in this row', severity: 'info' },
        'connection': { policy: 'optional-degraded', reason: 'connection is an optional probe in this row', severity: 'info' },
        'llm': { policy: 'optional-degraded', reason: 'llm is an optional probe in this row', severity: 'info' },
        'pluginManager': { policy: 'optional-degraded', reason: 'pluginManager is an optional probe in this row', severity: 'info' },
        'profileContext': { policy: 'optional-degraded', reason: 'profileContext is an optional probe in this row', severity: 'info' },
        'sessionProjections': { policy: 'optional-degraded', reason: 'sessionProjections is an optional probe in this row', severity: 'info' },
        'settings': { policy: 'optional-degraded', reason: 'settings is an optional probe in this row', severity: 'info' },
        'skills': { policy: 'optional-degraded', reason: 'skills is an optional probe in this row', severity: 'info' },
        'storageDomain': { policy: 'optional-degraded', reason: 'storageDomain is an optional probe in this row', severity: 'info' },
        'subagents': { policy: 'optional-degraded', reason: 'subagents is an optional probe in this row', severity: 'info' },
        'systemPrompt': { policy: 'optional-degraded', reason: 'systemPrompt is an optional probe in this row', severity: 'info' },
        'tools': { policy: 'optional-degraded', reason: 'tools is an optional probe in this row', severity: 'info' },
                'pluginInventory': { policy: 'optional-degraded', reason: 'the live plugin inventory view is read through the platform port', severity: 'info' },
        'userQuestions': { policy: 'optional-degraded', reason: 'userQuestions is an optional probe in this row', severity: 'info' },
        'workingDirectory': { policy: 'optional-degraded', reason: 'workingDirectory is an optional probe in this row', severity: 'info' },
      },
      provides: ['evolutionPlatform'],
      consumes: {
      },
      emits: [],
      clientSeats: [],
    },
  },
}
