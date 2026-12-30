import {TablesDB, Storage} from 'node-appwrite';
import {defaultDiaryGroup} from '../domain/diary-groups.mjs';
import {prepareNotePhoto, NOTE_MEDIA_NAMESPACE} from '../note-photos.mjs';
import {diaryEnergy} from '../diary-tools.mjs';
import {takePhotoAnalyzeBudget} from '../provider-budget.mjs';
import {snapshotsView, prepareSnapshot, SNAPSHOT_MEDIA_NAMESPACE} from '../snapshots.mjs';
import {createCloudPhotoAnalyzer, measurePhotoStep} from '../cloud-photo.mjs';
import {stagePhotoMedia} from '../photo-storage.mjs';
import {loadCatalogIndex} from '../catalog-index.mjs';
import {createWorkspaceStore} from '../workspace-store.mjs';
import {previewDiaryItem, captureCatalogFood} from '../domain/workspace.mjs';
import {readOnly, mutatesReminders, hasAllowedKeys, reviewedPhoto, parseNotePhotoInput} from '../appwrite-context.mjs';

export function buildMediaAndPhotoMethods(ctx) {
  const {data, readPartialView, readPartialStateEnsured, readStateEnsured, elevated, catalogReader, sweepOwnerMedia} = ctx;
  return {
    snapshots: readOnly(secret =>
      readPartialView(secret, {families: ['version', 'settings', 'progressSnapshots']}, snapshotsView),
    ),
    prepareNotePhoto: async (secret, input) => {
      await data(secret);
      return prepareNotePhoto(input);
    },
    saveNotePhoto: mutatesReminders(async (secret, input) => {
      const {supplied, action} = parseNotePhotoInput(input);
      const {owner, repository} = await data(secret);
      const db = new TablesDB(elevated());
      const storage = new Storage(elevated());
      const photo = supplied.mode === 'replace' ? await reviewedPhoto({id: supplied.id, dataUrl: supplied.dataUrl}) : null;
      const result = await createWorkspaceStore(db, owner).command(
        {requestId: input.requestId, revision: input.revision, ...action},
        catalogReader(repository),
        photo ? {photo, stageMedia: c => stagePhotoMedia({db, storage, owner, photo, namespace: NOTE_MEDIA_NAMESPACE, ...c})} : {},
      );
      if (supplied.mode !== 'keep') void sweepOwnerMedia(owner).catch(() => {});
      return result;
    }),
    prepareSnapshot: readOnly((secret, input) =>
      readPartialView(
        secret,
        {families: ['version', 'profile', 'settings', 'biometrics', 'progressSnapshots']},
        state => prepareSnapshot(state, input),
      ),
    ),
    saveSnapshot: mutatesReminders(async (secret, input) => {
      const allowed = ['requestId', 'revision', 'photo', 'date', 'time', 'title', 'note', 'vitals', 'captureMeasurements'];
      if (!hasAllowedKeys(input, allowed)) throw Object.assign(Error('Invalid snapshot fields.'), {code: 400});
      const {owner, repository} = await data(secret);
      const db = new TablesDB(elevated());
      const storage = new Storage(elevated());
      const photo = await reviewedPhoto(input.photo);
      const {requestId, revision, photo: ignored, ...metadata} = input;
      return createWorkspaceStore(db, owner).command(
        {requestId, revision, type: 'snapshot.add', payload: {photoId: photo.id, ...metadata}},
        catalogReader(repository),
        {photo, stageMedia: c => stagePhotoMedia({db, storage, owner, photo, namespace: SNAPSHOT_MEDIA_NAMESPACE, ...c})},
      );
    }),
    analyzePhoto: async (secret, input, signal) => {
      const started = performance.now(), stages = {};
      const {owner, repository, storage} = await measurePhotoStep(stages, 'accountMs', () => data(secret));
      await measurePhotoStep(stages, 'budgetMs', () => takePhotoAnalyzeBudget(new TablesDB(elevated()), {database: ctx.config.database, owner}));

      async function loadSearch() {
        const head = await new TablesDB(ctx.session(secret))
          .getRow({databaseId: ctx.config.database, tableId: 'catalog_heads', rowId: 'active'})
          .catch(() => null);
        if (head) {
          try {
            const catalog = await loadCatalogIndex({storage, head, namespace: ctx.config.endpoint + '/' + ctx.config.project});
            return (query, {limit}) => catalog.ingredientCandidates(query, limit);
          } catch {
            // Use TablesDB when the compact catalog is unavailable.
          }
        }
        return (query, {limit}) => repository.search({query, limit, offset: 0});
      }
      let state;
      const result = await createCloudPhotoAnalyzer().analyze(input, {
        owner, signal, stages,
        async prepareMatching() {
          const [workspace, search] = await Promise.all([
            measurePhotoStep(stages, 'workspaceMs', () => readStateEnsured(owner, repository)),
            measurePhotoStep(stages, 'catalogMs', loadSearch),
          ]);
          state = workspace;
          return {foods: state.foods, search};
        },
      });
      const previewStart = performance.now();
      try {
        const matched = (result.suggestions ?? [])
          .filter(row => row.kind === 'observation' && row.selection?.id)
          .map(suggestion => ({
            suggestion,
            candidate: suggestion.candidates?.find(c => c.ref.id === suggestion.selection?.id && c.ref.kind === suggestion.selection?.kind),
          }))
          .filter(({candidate}) => Boolean(candidate));
        if (matched.length) {
          const previewState = structuredClone(state);
          const localIds = new Set(previewState.foods.map(f => f.id));
          const missingIds = [...new Set(matched.map(({candidate}) => candidate.ref.id).filter(id => !localIds.has(id)))];
          const readFood = catalogReader(repository);
          const fetched = await measurePhotoStep(stages, 'previewFoodReadsMs', () => Promise.all(missingIds.map(async id => [id, await readFood(id)])));
          const capturedIds = new Map();
          for (const [id, food] of fetched) {
            if (food) capturedIds.set(id, captureCatalogFood(previewState, food).id);
          }
          const today = new Date().toISOString().slice(0, 10);
          for (const {suggestion, candidate} of matched) {
            try {
              const foodId = capturedIds.get(candidate.ref.id) ?? candidate.ref.id;
              const estimate = suggestion.portionEstimate;
              const payload = {
                foodId,
                date: today,
                time: '12:00',
                group: defaultDiaryGroup,
                ...(Number.isFinite(candidate.grams) && candidate.grams > 0 && estimate
                  ? {quantity: estimate.grams, unit: 'g'}
                  : {amount: 1}),
              };
              const preview = previewDiaryItem(previewState, payload);
              suggestion.preview = {...preview, energy: diaryEnergy(previewState, preview.nutrition.totals.calories)};
            } catch {
              // Fall back to on-demand /api/diary/preview if an individual row cannot be precomputed.
            }
          }
        }
      } catch {
        // Never fail photo analysis if preview precomputation fails.
      }
      stages.previewMs = Math.round(performance.now() - previewStart);
      stages.serviceMs = Math.round(performance.now() - started);
      return result;
    },
    savePhoto: mutatesReminders(async (secret, input, _signal, {reviewSavedAt} = {}) => {
      const allowed = ['requestId', 'revision', 'photo', 'reviewToken', 'date', 'time', 'group', 'rows', 'destination'];
      if (!hasAllowedKeys(input, allowed)) {
        throw Object.assign(Error('Invalid photo fields.'), {code: 400, publicMessage: 'Invalid photo fields.'});
      }
      const {owner, repository} = await data(secret);
      const db = new TablesDB(elevated());
      const storage = new Storage(elevated());
      const photo = await reviewedPhoto(input.photo);
      const {requestId, revision, reviewToken, date, time, group, rows, destination} = input;
      return createWorkspaceStore(db, owner).command(
        {
          requestId,
          revision,
          type: 'photo.log',
          payload: {photoId: photo.id, reviewToken, date, time, group, rows, ...(destination === undefined ? {} : {destination})},
        },
        catalogReader(repository),
        {
          owner,
          reviewSecret: process.env.PHOTO_REVIEW_SECRET,
          photo,
          reviewSavedAt,
          stageMedia: c => stagePhotoMedia({db, storage, owner, photo, ...c}),
        },
      );
    }),
    readMedia: readOnly(async (secret, namespace, id) => {
      const {owner, repository, storage} = await data(secret);
      const collection = namespace === 'progress_photos' ? 'progressSnapshots' : namespace === NOTE_MEDIA_NAMESPACE ? 'notes' : null;
      if (collection) {
        const partial = await readPartialStateEnsured(owner, repository, {families: ['version', collection]});
        if (!(partial.state[collection] ?? []).some(row => row.imageId === id)) {
          throw Object.assign(Error('Photo not found.'), {code: 404});
        }
      }
      const fileId = await repository.media(namespace, id);
      return storage.getFileView({bucketId: 'private-media', fileId});
    }),
  };
}
