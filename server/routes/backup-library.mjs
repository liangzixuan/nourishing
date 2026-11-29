import {DEFAULT_BODY_BYTES, MB, fail, requireParams, string} from './shared.mjs';

export function registerBackupAndLibraryRoutes(add) {
  for (const [path, method, maxBytes] of [
    ['/api/backup/inspect', 'inspectBackup', 20_000_000],
    ['/api/backup/media', 'uploadBackupMedia', 5 * MB],
    ['/api/backup/restore', 'restoreBackup', DEFAULT_BODY_BYTES],
    ['/api/backup/recovery/inspect', 'inspectRecovery', DEFAULT_BODY_BYTES],
  ]) {
    add('POST', path, {
      auth: 'prebody',
      noSearch: 'Invalid backup request.',
      maxBytes,
      handler: async ({api, secret, body, json}) => json(200, await api[method](secret, body)),
    });
  }
  add('GET', '/api/backup/recoveries', {
    auth: 'secret',
    noSearch: 'Invalid recovery query.',
    handler: async ({api, secret, json}) => json(200, await api.listRecoveries(secret)),
  });
  add('GET', '/api/backup/export', {
    auth: 'secret',
    noSearch: 'Invalid backup query.',
    handler: async ({api, secret, json}) => json(200, await api.exportBackup(secret)),
  });
  add('POST', '/api/library/command', {
    auth: 'prebody',
    noSearch: 'Invalid editor request.',
    maxBytes: 4 * MB,
    handler: async ({api, secret, body, json}) => {
      if (!['library.retirement', 'food.save', 'recipe.save', 'meal.save', 'library.edit'].includes(body?.type)) {
        fail(400, 'Choose a library action.');
      }
      return json(200, await api.workspaceCommand(secret, body));
    },
  });
  add('POST', '/api/library/preview', {
    auth: 'prebody',
    noSearch: 'Invalid editor request.',
    maxBytes: 4 * MB,
    handler: async ({api, secret, body, json}) => json(200, await api.previewLibrary(secret, body)),
  });
  add('POST', '/api/library/edit-preview', {
    auth: 'prebody',
    noSearch: 'Invalid editor request.',
    maxBytes: 4 * MB,
    handler: async ({api, secret, body, json}) => json(200, await api.previewLibraryEdit(secret, body)),
  });
  add('GET', '/api/library', {
    auth: 'secret',
    noSearch: 'Invalid query.',
    handler: async ({api, secret, json}) => json(200, await api.library(secret)),
  });
  add('GET', '/api/library/favorites', {
    auth: 'secret',
    noSearch: 'Invalid library request.',
    handler: async ({api, secret, json}) => json(200, await api.favorites(secret)),
  });
  add('GET', '/api/library/tools', {
    auth: 'secret',
    handler: async ({api, secret, url, json}) =>
      json(200, await api.libraryTools(secret, requireParams(url.searchParams, ['kind', 'id'], ['kind', 'id'], 'Choose a library item.'))),
  });
  add('GET', '/api/library/item', {
    auth: 'secret',
    handler: async ({api, secret, url, json}) => {
      requireParams(url.searchParams, ['kind', 'id', 'entryId'], [], 'Invalid query.');
      const kind = url.searchParams.get('kind');
      if (!['food', 'recipe', 'meal'].includes(kind)) fail(400, 'Choose a library item.');
      return json(
        200,
        await api.libraryItem(
          secret,
          kind,
          string(url.searchParams.get('id'), 1, 1000),
          url.searchParams.has('entryId') ? string(url.searchParams.get('entryId'), 1, 1000) : null,
        ),
      );
    },
  });
  add('GET', '/api/library/food-copy', {
    auth: 'secret',
    handler: async ({api, secret, url, json}) => {
      const params = requireParams(url.searchParams, ['kind', 'id'], ['kind', 'id'], 'Choose one food.');
      return json(200, await api.foodCopy(secret, {kind: params.kind, id: params.id}));
    },
  });
}
