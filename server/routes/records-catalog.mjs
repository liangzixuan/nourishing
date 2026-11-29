import {readCloudFoodSearchQuery} from '../food-search.mjs';
import {fail, requireParams, string} from './shared.mjs';

export function registerRecordsAndCatalogRoutes(add) {
  add('GET', '/api/pause-life', {
    auth: 'secret',
    noSearch: 'Invalid query.',
    handler: async ({api, secret, json}) => json(200, await api.pauseLife(secret)),
  });
  add('GET', '/api/display', {
    auth: 'secret',
    noSearch: 'Invalid query.',
    handler: async ({api, secret, json}) => json(200, await api.display(secret)),
  });
  add('GET', '/api/charts', {
    auth: 'secret',
    handler: async ({api, secret, url, json}) =>
      json(200, await api.charts(secret, requireParams(url.searchParams, ['to', 'card'], ['to'], 'Choose chart dates.'))),
  });
  for (const [path, method] of [
    ['/api/dashboard', 'dashboard'],
    ['/api/profile-settings', 'profileSettings'],
    ['/api/nutrient-targets', 'nutrientTargets'],
    ['/api/targets', 'targets'],
    ['/api/target-policies', 'targetPolicies'],
  ]) {
    add('GET', path, {
      auth: 'secret',
      handler: async ({api, secret, url, json}) => json(200, await api[method](secret, requireParams(url.searchParams, ['date']).date)),
    });
  }
  add('GET', '/api/nutrition-report', {
    auth: 'secret',
    handler: async ({api, secret, url, json}) => {
      const input = requireParams(url.searchParams, ['from', 'to', 'dayFilter', 'includeToday', 'includeSupplements']);
      for (const key of ['includeToday', 'includeSupplements']) {
        if (!['true', 'false'].includes(input[key])) fail(400, 'Invalid report filter.');
        input[key] = input[key] === 'true';
      }
      return json(200, await api.nutritionReport(secret, input));
    },
  });
  add('GET', '/api/repeats', {
    auth: 'secret',
    handler: async ({api, secret, url, json}) => json(200, await api.repeats(secret, requireParams(url.searchParams, ['date']).date)),
  });
  add('GET', '/api/records/options', {
    auth: 'secret',
    handler: async ({api, secret, url, json}) => json(200, await api.recordOptions(secret, requireParams(url.searchParams, ['date']).date)),
  });
  add('GET', '/api/records/exercise-catalog', {
    auth: 'secret',
    noSearch: 'Invalid query.',
    handler: async ({api, secret, json}) => json(200, await api.exerciseCatalog(secret)),
  });
  add('GET', '/api/records/item', {
    auth: 'secret',
    handler: async ({api, secret, url, json}) =>
      json(200, await api.recordItem(secret, requireParams(url.searchParams, ['collection', 'id']))),
  });
  add('GET', '/api/records/exercises', {
    auth: 'secret',
    handler: async ({api, secret, url, json}) => {
      const params = requireParams(url.searchParams, ['q', 'offset'], []);
      if (params.offset !== undefined && !/^(?:0|[1-9]\d*)$/.test(params.offset)) fail(400, 'Invalid exercise search.');
      const offset = Number(params.offset ?? 0);
      if (!Number.isSafeInteger(offset) || offset < 0 || (params.q?.length ?? 0) > 200) fail(400, 'Invalid exercise search.');
      return json(200, await api.exercises(secret, {q: params.q ?? '', offset}));
    },
  });
  add('GET', '/api/records/exercise-estimate', {
    auth: 'secret',
    handler: async ({api, secret, url, json}) => {
      const params = requireParams(url.searchParams, ['date', 'code', 'minutes']);
      if (!/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(params.minutes)) fail(400, 'Enter exercise minutes.');
      return json(200, await api.exerciseEstimate(secret, {...params, minutes: Number(params.minutes)}));
    },
  });
  add('POST', '/api/workspace/command', {
    auth: 'secret',
    handler: async ({api, secret, body, json}) => json(200, await api.workspaceCommand(secret, body)),
  });
  add('POST', '/api/target-policies/template-preview', {
    auth: 'secret',
    noSearch: 'Invalid query.',
    handler: async ({api, secret, body, json}) => json(200, await api.targetTemplatePreview(secret, body)),
  });
  add('POST', '/api/target-policies/preview', {
    auth: 'secret',
    noSearch: 'Invalid query.',
    handler: async ({api, secret, body, json}) => json(200, await api.previewTargetPolicy(secret, body)),
  });
  add('GET', '/api/food-search', {
    auth: 'secret',
    handler: async ({api, secret, url, json}) => {
      let input;
      try {
        input = readCloudFoodSearchQuery(url.searchParams);
      } catch (error) {
        if (error.status === 400) fail(400, error.message);
        throw error;
      }
      return json(200, await api.foodSearch(secret, input));
    },
  });
  add('POST', '/api/food-search/preview', {
    auth: 'secret',
    noSearch: 'Invalid preview.',
    handler: async ({api, secret, body, json}) => json(200, await api.previewFoodMultiAdd(secret, body)),
  });
  add('GET', '/api/diary', {
    auth: 'secret',
    handler: async ({api, secret, url, json}) => {
      requireParams(url.searchParams, ['date'], []);
      const date = url.searchParams.get('date');
      const parsed = new Date(`${date}T12:00:00Z`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? '') || !Number.isFinite(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== date) {
        fail(400, 'Choose a valid date.');
      }
      return json(200, await api.readDiary(secret, date));
    },
  });
  add('GET', '/api/catalog/status', {
    auth: 'secret',
    noSearch: 'Invalid query.',
    handler: async ({api, secret, json}) => json(200, await api.catalogStatus(secret)),
  });
  add('GET', '/api/catalog/search-index', {
    auth: 'secret',
    noSearch: 'Invalid query.',
    handler: async ({api, secret, json}) => json(200, await api.catalogSearchIndex(secret)),
  });
  add('GET', '/api/catalog/nutrition-pack', {
    auth: 'secret',
    noSearch: 'Invalid query.',
    handler: async ({api, secret, req, headers}) => {
      const {etag, bytes} = await api.catalogNutritionPack(secret, req.headers.get('if-none-match'));
      headers.set('ETag', etag);
      if (bytes === null) return new Response(null, {status: 304, headers});
      headers.set('Content-Type', 'application/octet-stream');
      return new Response(bytes, {headers});
    },
  });
  add('GET', '/api/catalog/search', {
    auth: 'secret',
    handler: async ({api, secret, url, json}) => {
      requireParams(url.searchParams, ['q', 'offset', 'limit'], []);
      const query = url.searchParams.get('q') ?? '';
      const offset = Number(url.searchParams.get('offset') ?? 0);
      const limit = Number(url.searchParams.get('limit') ?? 25);
      if (query.length > 200 || !Number.isSafeInteger(offset) || offset < 0 || offset > 100000 || !Number.isInteger(limit) || limit < 1 || limit > 100) {
        fail(400, 'Invalid search.');
      }
      return json(200, await api.searchCatalog(secret, {query, offset, limit}));
    },
  });
  add('GET', '/api/catalog/food-details', {
    auth: 'secret',
    handler: async ({api, secret, url, json}) => {
      const ids = url.searchParams.getAll('id');
      if ([...url.searchParams.keys()].some(key => key !== 'id') || !ids.length || ids.length > 25 || new Set(ids).size !== ids.length) {
        fail(400, 'Choose one page of catalog foods.');
      }
      return json(200, await api.catalogFoodDetails(secret, ids.map(id => string(id, 1, 1000))));
    },
  });
  add('GET', '/api/catalog/food', {
    auth: 'secret',
    handler: async ({api, secret, url, json}) => {
      requireParams(url.searchParams, ['id'], []);
      return json(200, await api.readCatalogFood(secret, string(url.searchParams.get('id'), 1, 1000)));
    },
  });
  add('GET', '/api/media', {
    auth: 'secret',
    handler: async ({api, secret, url, headers}) => {
      requireParams(url.searchParams, ['namespace', 'id'], []);
      const id = string(url.searchParams.get('id'), 1, 1000);
      const namespace = url.searchParams.get('namespace');
      if (!['meal_photos', 'note_photos', 'progress_photos'].includes(namespace) || !/^([a-f0-9]{64})$/.test(id)) {
        fail(400, 'Invalid image.');
      }
      const bytes = await api.readMedia(secret, namespace, id);
      headers.set('Content-Type', 'image/jpeg');
      return new Response(bytes, {headers});
    },
  });
}
