import {fail, fields, requireParams} from './shared.mjs';

export function registerHealthAndSharingRoutes(add) {
  add('GET', '/api/glucose-timeline', {
    auth: 'secret',
    handler: async ({api, secret, url, json}) => {
      const input = requireParams(url.searchParams, ['from', 'to', 'compare'], ['from', 'to'], 'Choose a date range.');
      if (Object.hasOwn(input, 'compare')) {
        try {
          input.compare = JSON.parse(input.compare);
        } catch {
          fail(400, 'Choose a comparison.');
        }
      }
      return json(200, await api.glucoseTimeline(secret, input));
    },
  });
  add('GET', '/api/cycle', {
    auth: 'secret',
    handler: async ({api, secret, url, json}) => {
      const input = requireParams(url.searchParams, ['from', 'to'], ['from', 'to'], 'Choose a date range.');
      return json(200, await api.cycleView(secret, input));
    },
  });
  for (const [path, kind] of [
    ['/api/cycle/preview', 'preview'],
    ['/api/cycle/removal-preview', 'removal-preview'],
    ['/api/cycle/import', 'import'],
    ['/api/cycle/remove', 'remove'],
  ]) {
    add('POST', path, {
      auth: 'prebody',
      noSearch: 'Invalid cycle request.',
      maxBytes: 20_000_000,
      handler: async ({api, secret, body, json}) => {
        if (kind === 'preview') return json(200, await api.cycleImportPreview(secret, body));
        if (kind === 'removal-preview') return json(200, await api.cycleRemovalPreview(secret, body));
        if (body?.type !== (kind === 'import' ? 'cycle.import' : 'cycle.remove')) fail(400, 'Choose a cycle action.');
        return json(200, await api.workspaceCommand(secret, body));
      },
    });
  }
  add('GET', '/api/library/share', {
    auth: 'secret',
    handler: async ({api, secret, url, json}) =>
      json(200, await api.libraryShare(secret, requireParams(url.searchParams, ['kind', 'id'], ['kind', 'id'], 'Choose a library item.'))),
  });
  add('POST', '/api/library/share/preview', {
    auth: 'prebody',
    noSearch: 'Invalid library request.',
    maxBytes: 20_000_000,
    handler: async ({api, secret, body, json}) => json(200, await api.librarySharePreview(secret, body)),
  });
  add('POST', '/api/library/share/import', {
    auth: 'prebody',
    noSearch: 'Invalid library request.',
    maxBytes: 20_000_000,
    handler: async ({api, secret, body, json}) => {
      if (body?.type !== 'share.import') fail(400, 'Choose a shared library item.');
      return json(200, await api.workspaceCommand(secret, body));
    },
  });
  add('POST', '/api/library/food-print', {
    auth: 'prebody',
    noSearch: 'Invalid library request.',
    maxBytes: 20_000_000,
    handler: async ({api, secret, body, json}) => {
      fields(body, ['id', 'includeNotes']);
      return json(200, await api.libraryFoodPrint(secret, body));
    },
  });
  add('GET', '/api/coach/preferences', {
    auth: 'secret',
    noSearch: 'Invalid query.',
    handler: async ({api, secret, json}) => json(200, await api.coachPreferences(secret)),
  });
  add('POST', '/api/coach/answer', {
    auth: 'prebody',
    noSearch: 'Invalid Coach request.',
    handler: async ({api, secret, body, json}) => {
      fields(body, ['date', 'question', 'preferencesRevision']);
      return json(200, await api.coachAnswer(secret, body));
    },
  });
  add('POST', '/api/coach/prompt', {
    auth: 'prebody',
    noSearch: 'Invalid Coach request.',
    handler: async ({api, secret, body, req, json}) => {
      fields(body, ['date', 'prompt', 'localHour']);
      return json(200, await api.coachPrompt(secret, body, req.signal));
    },
  });
}
