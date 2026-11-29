import {MB, fail, requireParams} from './shared.mjs';

export function registerDiaryAndReportRoutes(add) {
  add('GET', '/api/diary/ingredients', {
    auth: 'secret',
    handler: async ({api, secret, url, json}) =>
      json(200, await api.entryAdjustment(secret, requireParams(url.searchParams, ['kind', 'date', 'id'], ['kind', 'date', 'id'], 'Choose a diary item.'))),
  });
  add('POST', '/api/diary/ingredients/preview', {
    auth: 'prebody',
    noSearch: 'Invalid editor request.',
    maxBytes: 4 * MB,
    handler: async ({api, secret, body, json}) => json(200, await api.previewEntryAdjustment(secret, body)),
  });
  add('POST', '/api/diary/ingredients/save', {
    auth: 'prebody',
    noSearch: 'Invalid editor request.',
    maxBytes: 4 * MB,
    handler: async ({api, secret, body, json}) => {
      if (body?.type !== 'entry.ingredients.adjust') fail(400, 'Choose an ingredient action.');
      return json(200, await api.workspaceCommand(secret, body));
    },
  });
  add('POST', '/api/diary/tools/review', {
    auth: 'prebody',
    noSearch: 'Invalid diary query.',
    maxBytes: 4 * MB,
    handler: async ({api, secret, body, json}) => json(200, await api.diaryToolsReview(secret, body)),
  });
  add('POST', '/api/diary/tools/save', {
    auth: 'prebody',
    noSearch: 'Invalid diary query.',
    maxBytes: 4 * MB,
    handler: async ({api, secret, body, json}) => {
      const allowed = [
        'records.copy',
        'records.clear-amounts',
        'records.move-group',
        'records.set-time',
        'records.delete',
        'selection.meal',
        'selection.recipe',
        'diary.order',
        'diary.sort-all',
        'group.order',
      ];
      if (!allowed.includes(body?.type)) fail(400, 'Choose a diary action.');
      return json(200, await api.workspaceCommand(secret, body));
    },
  });
  add('POST', '/api/nutrient-detail', {
    auth: 'prebody',
    noSearch: 'Invalid diary query.',
    maxBytes: 4 * MB,
    handler: async ({api, secret, body, json}) => json(200, await api.nutrientDetail(secret, body)),
  });
  add('POST', '/api/nutrition-report/nutrient', {
    auth: 'prebody',
    noSearch: 'Invalid diary query.',
    handler: async ({api, secret, body, json}) => json(200, await api.reportNutrientDetail(secret, body)),
  });
  add('POST', '/api/diary/preview', {
    auth: 'secret',
    handler: async ({api, secret, body, json}) => json(200, await api.previewDiary(secret, body)),
  });
  add('GET', '/api/diary/calendar', {
    auth: 'secret',
    handler: async ({api, secret, url, json}) => {
      const {month} = requireParams(url.searchParams, ['month'], ['month'], 'Choose a calendar month.');
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) fail(400, 'Choose a calendar month.');
      return json(200, await api.diaryCalendar(secret, {month}));
    },
  });
  add('GET', '/api/print-report/options', {
    auth: 'secret',
    noSearch: 'Invalid report query.',
    handler: async ({api, secret, json}) => json(200, await api.printReportOptions(secret)),
  });
  add('POST', '/api/print-report/preview', {
    auth: 'prebody',
    noSearch: 'Invalid report query.',
    maxBytes: 4 * MB,
    handler: async ({api, secret, body, json}) => json(200, await api.previewPrintReport(secret, body)),
  });
  add('POST', '/api/reports/export', {
    auth: 'secret',
    handler: async ({api, secret, body, json}) => json(200, await api.exportReport(secret, body)),
  });
  add('GET', '/api/fasting', {
    auth: 'secret',
    handler: async ({api, secret, url, json}) => {
      const params = requireParams(url.searchParams, ['offset', 'limit', 'revision'], [], 'Invalid fasting query.');
      for (const key of ['offset', 'limit']) {
        if (params[key] !== undefined) {
          if (!/^(?:0|[1-9]\d*)$/.test(params[key])) fail(400, 'Invalid history page.');
          params[key] = Number(params[key]);
        }
      }
      return json(200, await api.fasting(secret, params));
    },
  });
  add('GET', '/api/food-insights/options', {
    auth: 'secret',
    noSearch: 'Invalid food insight query.',
    handler: async ({api, secret, json}) => json(200, await api.foodInsightOptions(secret)),
  });
  for (const [path, method] of [
    ['/api/food-insights/resolve', 'resolveFoodInsightIngredient'],
    ['/api/food-insights/oracle', 'foodOracle'],
    ['/api/food-insights/suggestions', 'foodSuggestions'],
    ['/api/food-insights/preview', 'previewFoodSuggestion'],
    ['/api/food-insights/ingredient-preview', 'previewFoodInsightIngredient'],
  ]) {
    add('POST', path, {
      auth: 'secret',
      noSearch: 'Invalid food insight query.',
      handler: async ({api, secret, body, json}) => json(200, await api[method](secret, body)),
    });
  }
}
