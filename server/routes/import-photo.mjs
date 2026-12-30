import {BARCODE_BODY_BYTES} from '../barcode.mjs';
import {CSV_BODY_BYTES} from '../csv-import.mjs';
import {MB} from './shared.mjs';

export function registerImportAndPhotoRoutes(add) {
  add('POST', '/api/text-log/parse', {
    auth: 'prebody',
    noSearch: 'Invalid text log request.',
    maxBytes: 60_100,
    handler: async ({api, secret, body, req, json}) => json(200, await api.parseTextLog(secret, body, req?.signal)),
  });
  add('POST', '/api/imports/csv/preview', {
    auth: 'prebody',
    noSearch: 'Invalid CSV request.',
    maxBytes: CSV_BODY_BYTES,
    handler: async ({api, secret, body, json}) => json(200, await api.previewCsvImport(secret, body)),
  });
  add('POST', '/api/imports/csv/import', {
    auth: 'prebody',
    noSearch: 'Invalid CSV request.',
    maxBytes: CSV_BODY_BYTES,
    handler: async ({api, secret, body, json}) => json(200, await api.importCsv(secret, body)),
  });
  for (const [path, method, maxBytes] of [
    ['/api/photos/save', 'savePhoto', 5 * MB],
    ['/api/barcode/save', 'barcodeSave', BARCODE_BODY_BYTES],
  ]) {
    add('POST', path, {
      auth: 'prebody',
      noSearch: 'Invalid review save request.',
      maxBytes,
      handler: async ({api, secret, body, req, json}) => {
        const stamp = req.headers.get('X-Nourishing-Review-Saved-At');
        const reviewSavedAt = stamp === null ? undefined : Date.parse(stamp);
        if (stamp !== null && (!Number.isFinite(reviewSavedAt) || new Date(reviewSavedAt).toISOString() !== stamp)) {
          throw Object.assign(Error('Invalid review save time.'), {code: 400, publicMessage: 'Invalid review save time.'});
        }
        return json(200, await api[method](secret, body, req.signal, {reviewSavedAt}));
      },
    });
  }
  for (const [path, method, maxBytes] of [
    ['/api/photos/analyze', 'analyzePhoto', 12 * MB],
    ['/api/snapshots/prepare', 'prepareSnapshot', 12 * MB],
    ['/api/snapshots/save', 'saveSnapshot', 5 * MB],
    ['/api/note-photos/prepare', 'prepareNotePhoto', 12 * MB],
    ['/api/note-photos/save', 'saveNotePhoto', 5 * MB],
  ]) {
    add('POST', path, {
      auth: 'prebody',
      noSearch: 'Invalid photo request.',
      maxBytes,
      handler: async ({api, secret, body, req, json}) => json(200, await api[method](secret, body, req.signal)),
    });
  }
  add('GET', '/api/snapshots', {
    auth: 'secret',
    noSearch: 'Invalid query.',
    handler: async ({api, secret, json}) => json(200, await api.snapshots(secret)),
  });
  for (const [path, method] of [
    ['/api/recipe-import', 'importRecipe'],
    ['/api/recipe-import/preview', 'previewRecipeImport'],
    ['/api/recipe-import/draft', 'recipeImportDraft'],
  ]) {
    add('POST', path, {
      auth: 'prebody',
      noSearch: 'Invalid recipe request.',
      maxBytes: 16 * MB,
      handler: async ({api, secret, body, json}) => json(200, await api[method](secret, body)),
    });
  }
  for (const [path, method] of [
    ['/api/barcode/lookup', 'barcodeLookup'],
    ['/api/barcode/preview', 'barcodePreview'],
    ['/api/branded/search', 'brandedSearch'],
  ]) {
    add('POST', path, {
      auth: 'prebody',
      noSearch: 'Invalid barcode request.',
      maxBytes: BARCODE_BODY_BYTES,
      handler: async ({api, secret, body, json}) => json(200, await api[method](secret, body)),
    });
  }
}
