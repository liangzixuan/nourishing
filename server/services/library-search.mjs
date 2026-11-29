import {TablesDB} from 'node-appwrite';
import {previewLibraryEdit, validateLibraryEdit} from '../library-edit.mjs';
import {foodCopyView, validateFoodCopySelection} from '../food-copy.mjs';
import {previewFoodMultiAdd, validateFoodMultiInput} from '../food-multi-add.mjs';
import {parseTextFoodLog} from '../text-log.mjs';
import {favoriteView} from '../library-extras.mjs';
import {lookupBarcode, searchBranded, previewBarcode, validateBarcodeLookup, validateBrandedSearch} from '../barcode.mjs';
import {takeBrandedBudget, takeRecipeImportBudget} from '../provider-budget.mjs';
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
import {mutatesReminders, mapViewError} from '../appwrite-context.mjs';

export function buildLibraryAndSearchMethods(ctx) {
  const {config, data, readView, insights, elevated, catalogReader} = ctx;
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
    barcodePreview: async (secret, input) => {
      const {owner} = await data(secret);
      return readView(secret, state => previewBarcode(state, input, {owner, reviewSecret: process.env.PHOTO_REVIEW_SECRET}));
    },
    barcodeSave: mutatesReminders(async (secret, input, _signal, {reviewSavedAt} = {}) => {
      const {owner, repository} = await data(secret);
      if (input?.type !== 'barcode.log') throw Object.assign(Error('Choose a barcode action.'), {code: 400});
      return createWorkspaceStore(new TablesDB(elevated()), owner).command(input, catalogReader(repository), {
        owner,
        reviewSavedAt,
        reviewSecret: process.env.PHOTO_REVIEW_SECRET,
      });
    }),
    libraryShare: (secret, input) => readView(secret, state => exportLibraryItem(state, input)),
    librarySharePreview: (secret, input) => readView(secret, state => previewSharedImport(state, input)),
    libraryFoodPrint: async (secret, input) => {
      const {owner} = await data(secret);
      return readView(secret, state => ({...previewFoodPrint(state, input), accountId: owner}));
    },
    favorites: secret => readView(secret, favoriteView),
    libraryTools: (secret, input) => readView(secret, state => libraryToolsView(state, input)),
    library: async secret => {
      const {owner, repository} = await data(secret);
      await createWorkspaceStore(new TablesDB(elevated()), owner).create();
      return libraryView(await repository.readState());
    },
    foodCopy: async (secret, selection) => {
      validateFoodCopySelection(selection);
      const {owner, repository} = await data(secret);
      const state = await repository.readState();
      const catalogFoods = selection.kind === 'catalog' ? new Map([[selection.id, (await repository.food(selection.id)).food]]) : new Map();
      try {
        return foodCopyView(state, selection, {owner, catalogFoods});
      } catch (error) {
        mapViewError(error);
      }
    },
    libraryItem: async (secret, kind, id, entryId) => {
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
    },
    previewLibraryEdit: async (secret, input) => {
      validateLibraryEdit(input);
      const {owner, repository} = await data(secret);
      const state = await repository.readState();
      const catalogFoods = await readActionFoods({type: 'library.edit', payload: input}, catalogReader(repository));
      try {
        return previewLibraryEdit(state, input, {owner, catalogFoods});
      } catch (error) {
        mapViewError(error, [400, 401, 404, 409]);
      }
    },
    previewLibrary: async (secret, input) => {
      const action = validateLibraryPreview(input);
      const {repository} = await data(secret);
      const state = await repository.readState();
      const prepared = captureActionFoods(state, action, await readActionFoods(action, catalogReader(repository)));
      return previewLibrary(state, {...input, draft: prepared.payload});
    },
    previewFoodMultiAdd: async (secret, input) => {
      validateFoodMultiInput(input);
      const {owner, repository} = await data(secret);
      const state = await repository.readState();
      const catalogFoods = await readActionFoods({type: 'food.multi.add', payload: input}, catalogReader(repository));
      try {
        return previewFoodMultiAdd(state, input, {owner, catalogFoods});
      } catch (error) {
        mapViewError(error, [400, 401, 404, 409]);
      }
    },
    catalogStatus: async secret => (await data(secret)).repository.catalogStatus(),
    searchCatalog: async (secret, input) => (await data(secret)).repository.search(input),
    foodSearch: (secret, input) => insights(secret, input, searchCloudFoods),
    catalogSearchIndex: async secret => {
      const source = await clientCatalog(secret);
      const catalog = await loadCatalogIndex(source);
      return {...catalog.clientSearchIndex(), generation: source.head.generation};
    },
    catalogNutritionPack: async (secret, knownTag) => {
      const source = await clientCatalog(secret);
      const etag = nutritionPackETag(source.head);
      const bytes = knownTag === etag ? null : await (await loadCatalogIndex(source)).clientNutritionPack();
      return {etag, bytes};
    },
    catalogFoodDetails: async (secret, ids) => (await data(secret)).repository.catalogFoodDetails(ids),
    readCatalogFood: async (secret, id) => (await data(secret)).repository.food(id),
    importRecipe: async (secret, input) => {
      if (typeof input?.url === 'string' && input.url.trim()) {
        const {owner} = await data(secret);
        await takeRecipeImportBudget(new TablesDB(elevated()), {database: config.database, owner});
      }
      return insights(secret, input, importRecipeUrl);
    },
    recipeImportDraft: (secret, input) => insights(secret, input, prepareRecipeImportDraft),
    previewRecipeImport: (secret, input) => insights(secret, input, previewRecipeImport),
    foodInsightOptions: secret => readView(secret, state => foodInsightOptions(state)),
    foodOracle: (secret, input) => insights(secret, input, foodOracle),
    foodSuggestions: (secret, input) => insights(secret, input, foodSuggestions),
    resolveFoodInsightIngredient: (secret, input) => insights(secret, input, resolveFoodInsightIngredient),
    previewFoodSuggestion: (secret, input) => insights(secret, input, previewFoodSuggestion),
    previewFoodInsightIngredient: (secret, input) => insights(secret, input, previewFoodInsightIngredient),
    parseTextLog: (secret, input) => insights(secret, input, parseTextFoodLog),
  };
}
