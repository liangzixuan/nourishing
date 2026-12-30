import {TablesDB} from 'node-appwrite';
import {previewLibraryEdit, validateLibraryEdit} from '../library-edit.mjs';
import {foodCopyView, validateFoodCopySelection} from '../food-copy.mjs';
import {previewFoodMultiAdd, validateFoodMultiInput} from '../food-multi-add.mjs';
import {parseNaturalTextFoodLog} from '../text-log.mjs';
import {favoriteView} from '../library-extras.mjs';
import {lookupBarcode, searchBranded, previewBarcode, validateBarcodeLookup, validateBrandedSearch} from '../barcode.mjs';
import {takeBrandedBudget, takeRecipeImportBudget, takeTextAnalyzeBudget} from '../provider-budget.mjs';
import {exportLibraryItem, previewSharedImport, previewFoodPrint} from '../library-sharing.mjs';
import {libraryToolsView} from '../library-tools.mjs';
import {importRecipeUrl, previewRecipeImport, prepareRecipeImportDraft} from '../recipe-import.mjs';
import {loadCatalogIndex, nutritionPackETag} from '../catalog-index.mjs';
import {searchCloudFoods} from '../food-search.mjs';
import {
  foodInsightOptions,
  foodOracle,
  foodSuggestions,
  previewFoodSuggestion,
  previewFoodInsightIngredient,
  resolveFoodInsightIngredient,
} from '../food-insights.mjs';
import {createWorkspaceStore} from '../workspace-store.mjs';
import {validateLibraryPreview, previewLibrary, readActionFoods, captureActionFoods} from '../workspace-commands.mjs';
import {libraryView, libraryItem} from '../library-view.mjs';
import {readOnly, mutatesReminders, mapViewError} from '../appwrite-context.mjs';

export function buildLibraryAndSearchMethods(ctx) {
  const {config, data, readView, readPartialView, readStateEnsured, insights, elevated, catalogReader} = ctx;
  async function clientCatalog(secret) {
    const {storage} = await data(secret);
    const head = await new TablesDB(ctx.session(secret)).getRow({
      databaseId: config.database, tableId: 'catalog_heads', rowId: 'active',
    });
    return {storage, head, namespace: config.endpoint + '/' + config.project};
  }
  return {
    barcodeLookup: async (secret, input) => {
      const {owner} = await data(secret);
      validateBarcodeLookup(input);
      await takeBrandedBudget(new TablesDB(elevated()), {database: config.database, owner, operation: 'product'});
      const usdaApiKey = process.env.USDA_FDC_API_KEY || 'DEMO_KEY';
      return readView(secret, state => lookupBarcode(state, input, {owner, reviewSecret: process.env.PHOTO_REVIEW_SECRET, usdaApiKey}));
    },
    brandedSearch: async (secret, input) => {
      const {owner} = await data(secret);
      validateBrandedSearch(input);
      await takeBrandedBudget(new TablesDB(elevated()), {database: config.database, owner, operation: 'search'});
      const usdaApiKey = process.env.USDA_FDC_API_KEY || 'DEMO_KEY';
      return searchBranded(input, {usdaApiKey});
    },
    barcodePreview: readOnly(async (secret, input) => {
      const {owner} = await data(secret);
      return readView(secret, state => previewBarcode(state, input, {owner, reviewSecret: process.env.PHOTO_REVIEW_SECRET}));
    }),
    barcodeSave: mutatesReminders(async (secret, input, _signal, {reviewSavedAt} = {}) => {
      const {owner, repository} = await data(secret);
      if (input?.type !== 'barcode.log') throw Object.assign(Error('Choose a barcode action.'), {code: 400});
      return createWorkspaceStore(new TablesDB(elevated()), owner).command(input, catalogReader(repository), {
        owner,
        reviewSavedAt,
        reviewSecret: process.env.PHOTO_REVIEW_SECRET,
      });
    }),
    libraryShare: readOnly((secret, input) => readView(secret, state => exportLibraryItem(state, input))),
    librarySharePreview: readOnly((secret, input) => readView(secret, state => previewSharedImport(state, input))),
    libraryFoodPrint: readOnly(async (secret, input) => {
      const {owner} = await data(secret);
      return readView(secret, state => ({...previewFoodPrint(state, input), accountId: owner}));
    }),
    favorites: readOnly(secret => readView(secret, favoriteView)),
    libraryTools: readOnly((secret, input) => readView(secret, state => libraryToolsView(state, input))),
    library: readOnly(async secret => {
      const {owner, repository} = await data(secret);
      return libraryView(await readStateEnsured(owner, repository));
    }),
    foodCopy: readOnly(async (secret, selection) => {
      validateFoodCopySelection(selection);
      const {owner, repository} = await data(secret);
      const state = await repository.readState();
      const catalogFoods = selection.kind === 'catalog' ? new Map([[selection.id, (await repository.food(selection.id)).food]]) : new Map();
      try {
        return foodCopyView(state, selection, {owner, catalogFoods});
      } catch (error) {
        mapViewError(error);
      }
    }),
    libraryItem: readOnly(async (secret, kind, id, entryId) => {
      const {repository} = await data(secret);
      const state = await repository.readState();
      const entry = entryId ? state.entries.find(row => row.id === entryId) : null;
      if (entryId && !entry) throw Object.assign(Error('This diary entry no longer exists.'), {code: 404});
      const resource = state[kind + 's'].find(row => row.id === id) ?? (kind === 'food' ? (await repository.food(id)).food : null);
      const viewState =
        kind === 'food' && !state.foods.some(row => row.id === id) ? {...state, foods: [...state.foods, resource]} : state;
      return {
        ...libraryItem(viewState, kind, resource, entry),
        ...(kind === 'food' ? {copySelection: {kind: state.foods.some(row => row.id === id) ? 'library' : 'catalog', id}} : {}),
      };
    }),
    previewLibraryEdit: readOnly(async (secret, input) => {
      validateLibraryEdit(input);
      const {owner, repository} = await data(secret);
      const state = await repository.readState();
      const catalogFoods = await readActionFoods({type: 'library.edit', payload: input}, catalogReader(repository));
      try {
        return previewLibraryEdit(state, input, {owner, catalogFoods});
      } catch (error) {
        mapViewError(error, [400, 401, 404, 409]);
      }
    }),
    previewLibrary: readOnly(async (secret, input) => {
      const action = validateLibraryPreview(input);
      const {repository} = await data(secret);
      const state = await repository.readState();
      const prepared = captureActionFoods(state, action, await readActionFoods(action, catalogReader(repository)));
      return previewLibrary(state, {...input, draft: prepared.payload});
    }),
    previewFoodMultiAdd: readOnly(async (secret, input) => {
      validateFoodMultiInput(input);
      const {owner, repository} = await data(secret);
      const state = await repository.readState();
      const catalogFoods = await readActionFoods({type: 'food.multi.add', payload: input}, catalogReader(repository));
      try {
        return previewFoodMultiAdd(state, input, {owner, catalogFoods});
      } catch (error) {
        mapViewError(error, [400, 401, 404, 409]);
      }
    }),
    catalogStatus: readOnly(async secret => (await data(secret)).repository.catalogStatus()),
    searchCatalog: readOnly(async (secret, input) => (await data(secret)).repository.search(input)),
    foodSearch: readOnly((secret, input) => insights(secret, input, searchCloudFoods)),
    catalogSearchIndex: readOnly(async secret => {
      const source = await clientCatalog(secret);
      const catalog = await loadCatalogIndex(source);
      return {...catalog.clientSearchIndex(), generation: source.head.generation};
    }),
    catalogNutritionPack: readOnly(async (secret, knownTag) => {
      const source = await clientCatalog(secret);
      const etag = nutritionPackETag(source.head);
      const bytes = knownTag === etag ? null : await (await loadCatalogIndex(source)).clientNutritionPack();
      return {etag, bytes};
    }),
    catalogFoodDetails: readOnly(async (secret, ids) => (await data(secret)).repository.catalogFoodDetails(ids)),
    readCatalogFood: readOnly(async (secret, id) => (await data(secret)).repository.food(id)),
    importRecipe: async (secret, input) => {
      if (typeof input?.url === 'string' && input.url.trim()) {
        const {owner} = await data(secret);
        await takeRecipeImportBudget(new TablesDB(elevated()), {database: config.database, owner});
      }
      return insights(secret, input, importRecipeUrl);
    },
    recipeImportDraft: readOnly((secret, input) => insights(secret, input, prepareRecipeImportDraft)),
    previewRecipeImport: readOnly((secret, input) => insights(secret, input, previewRecipeImport)),
    foodInsightOptions: readOnly(secret =>
      readPartialView(secret, {families: ['version', 'profile', 'settings']}, state => foodInsightOptions(state)),
    ),
    foodOracle: readOnly((secret, input) => insights(secret, input, foodOracle)),
    foodSuggestions: readOnly((secret, input) => insights(secret, input, foodSuggestions)),
    resolveFoodInsightIngredient: readOnly((secret, input) => insights(secret, input, resolveFoodInsightIngredient)),
    previewFoodSuggestion: readOnly((secret, input) => insights(secret, input, previewFoodSuggestion)),
    previewFoodInsightIngredient: readOnly((secret, input) => insights(secret, input, previewFoodInsightIngredient)),
    parseTextLog: async (secret, input, signal) => {
      const {owner} = await data(secret);
      return insights(secret, input, (state, catalog, payload) =>
        parseNaturalTextFoodLog(state, catalog, payload, {
          signal,
          checkBudget: () => takeTextAnalyzeBudget(new TablesDB(elevated()), {database: config.database, owner}),
        }),
      );
    },
  };
}
