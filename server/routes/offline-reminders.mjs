export function registerOfflineAndReminderRoutes(add) {
  add('GET', '/api/offline', {
    auth: 'secret',
    noSearch: 'Invalid offline request.',
    handler: async ({api, secret, json}) => json(200, await api.offlineSnapshot(secret)),
  });
  add('POST', '/api/offline/commands', {
    auth: 'prebody',
    noSearch: 'Invalid offline request.',
    maxBytes: 601_000,
    handler: async ({api, secret, body, json}) => json(200, await api.offlineCommand(secret, body)),
  });
  add('GET', '/api/reminders', {
    auth: 'secret',
    noSearch: 'Invalid notification request.',
    handler: async ({api, secret, json}) => json(200, await api.reminders(secret)),
  });
  add('GET', '/api/reminders/connection', {
    auth: 'secret',
    noSearch: 'Invalid notification request.',
    handler: async ({api, secret, json}) => json(200, await api.pushConnection(secret)),
  });
  for (const [path, method] of [
    ['/api/reminders/subscribe', 'subscribePush'],
    ['/api/reminders/unsubscribe', 'unsubscribePush'],
    ['/api/reminders/test', 'testPush'],
    ['/api/reminders/schedule', 'saveReminder'],
    ['/api/reminders/schedule/delete', 'deleteReminder'],
    ['/api/reminders/settings', 'reminderSettings'],
  ]) {
    add('POST', path, {
      auth: 'prebody',
      noSearch: 'Invalid notification request.',
      handler: async ({api, secret, body, json}) => json(200, await api[method](secret, body)),
    });
  }
}
