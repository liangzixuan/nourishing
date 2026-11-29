import {CHROME_EXECUTABLE} from './_chrome.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFileSync, existsSync} from 'node:fs';
import {resolve, extname} from 'node:path';
import {gzipSync} from 'node:zlib';
import {compactFoodSource} from '../server/domain/catalog-source.mjs';
import {foodSourceFacts} from '../server/domain/food-catalog-identity.mjs';
import {contentDigest} from '../server/domain/content-digest.mjs';
import {buildClientNutritionPack} from '../server/client-nutrition-pack.mjs';
import {chromium} from 'playwright-core';
import {signPhotoReview,verifyPhotoReview} from '../server/cloud-photo.mjs';
import {normalizePhoto} from '../server/domain/photo-images.mjs';
import {randomBytes} from 'node:crypto';
import {barcodeAssets} from '../scripts/package-barcode-assets.mjs';
import {createWebHandler} from '../server/http.mjs';
import {initialState, act, previewDiaryItem} from '../server/domain/workspace.mjs';
import {applyWorkspaceCommand,captureActionFoods} from '../server/workspace-commands.mjs';
import {createDataRepository} from '../server/data-repository.mjs';
import {diaryStoreFixture} from './fixtures/diary-store.mjs';
import {dashboardView} from '../server/dashboard-view.mjs';
import {chartSurfaceView} from '../server/dashboard-pinned-charts.mjs';
import {reportView, targetView} from '../server/nutrition-views.mjs';
import {targetPolicyView, previewTargetPolicy} from '../server/target-policy-view.mjs';
import {displayView} from '../server/display-settings.mjs';
import {profileSettingsView} from '../server/profile-settings.mjs';
import {fastingView} from '../server/fasting.mjs';
import {repeatView} from '../server/repeat-view.mjs';
import {libraryView, libraryItem} from '../server/library-view.mjs';
import {favoriteView} from '../server/library-extras.mjs';
import {offlineSnapshot as projectOfflineSnapshot} from '../server/offline.mjs';
import {digest,rowId} from '../server/data-codec.mjs';

const TINY_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAD0lEQVQImWPowAEYhpYEANsRZgE07zdlAAAAAElFTkSuQmCC';

function todayLocal() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

async function createFixture({nutritionPack=false}={}) {
  const state = initialState();
  const reviewSecret = randomBytes(32).toString('hex');
  const today = todayLocal();
  state.settings.groups = ['Uncategorized', 'Breakfast', 'Lunch'];
  state.foods.push({
    id: 'oats',
    name: 'Fixture Oats',
    serving: '100 g',
    grams: 100,
    nutrients: {calories: 200, protein: 8, carbs: 34, fat: 3},
  });
  act(state, 'entry.add', {date: today, time: '08:00', group: 'Breakfast', foodId: 'oats', quantity: 100, unit: 'g'});

  const data = diaryStoreFixture(state);
  const catalogFood={
    id:'usda:fixture:71',name:'Apple, raw',serving:'100 g',grams:100,readOnly:true,sample:false,dataQuality:'Canonical analysis notes',
    nutrients:{calories:52,protein:0.26,carbs:13.81,fat:0.17,potassium:107,sodium:0},
    portions:[{id:'slice',label:'Slice',grams:25}],source:{name:'USDA',datasetId:'fixture',fdcId:71,attribution:'Fixture source credit',recordLocator:{fdcId:71},archiveSha256:'a'.repeat(64)},
  };
  const banana={...catalogFood,id:'usda:fixture:72',name:'Banana, raw',source:{...catalogFood.source,fdcId:72,recordLocator:{fdcId:72}},nutrients:{calories:89,potassium:358,sodium:0}};
  const makePack=async(generation,appleCalories=52)=>{
    const apple={...catalogFood,nutrients:{...catalogFood.nutrients,calories:appleCalories}};
    const nutrientIds=Object.keys(apple.nutrients),foods=[apple,banana];
    const rows=foods.map(({dataQuality,...food})=>({...food,nutrients:Object.entries(food.nutrients).flatMap(([key,value])=>[nutrientIds.indexOf(key),value])}));
    const bytes=await buildClientNutritionPack({generation,nutrientIds,sources:[{}],foods:rows,sourceFactDigests:Object.fromEntries(foods.map(f=>[f.id,contentDigest(foodSourceFacts(f))]))},foods.map(f=>[0,compactFoodSource(f.source)]));
    return {bytes,etag:'W/"nutrition-v1-'+digest(generation)+'"'};
  };
  let pack=nutritionPack?await makePack('cat-1'):null;
  const generation='cat-1',catalogRowId=rowId(generation,catalogFood.id);
  data.table('catalog_heads').set('active',{generation});
  data.table('catalog_foods').set(catalogRowId,{$id:catalogRowId,generation,sourceId:catalogFood.id,payload:JSON.stringify(catalogFood)});
  const repository = createDataRepository(data.db, 'fixture');
  const clock = {now: new Date(), timeZone: 'UTC', asOf: new Date().toISOString()};
  let apiDelayMs = 0;
  let accountName = 'Fixture User';
  let pushConnected = false;
  const pushPublicKey = Buffer.alloc(65, 1).toString('base64url');
  const pushEndpoint = 'https://fcm.googleapis.com/fcm/send/budget-fixture';
  const pushStatus = () => ({
    configured: true,
    paused: true,
    revision: 0,
    publicKey: pushPublicKey,
    devices: pushConnected
      ? [{id: 'a'.repeat(36), label: 'This browser', currentOrigin: true, endpointDigest: digest(pushEndpoint)}]
      : [],
    limit: 8,
  });
  const apiHits = [];
  const staticHits = [];

  const service = {
    current: async () => ({
      id: 'fixture',
      name: accountName,
      email: 'fixture@example.com',
      emailVerified: true,
      profile: {timeZone: 'UTC', units: 'metric'},
    }),
    updateAccount: async (_, input) => {
      if (input.kind === 'name') accountName = input.name;
      return {
        ok: true,
        account: {id: 'fixture', name: accountName, email: 'fixture@example.com', emailVerified: true},
      };
    },
    readDiary: async (_, day) => repository.diaryFromState(state, day, clock),
    offlineSnapshot: async () => projectOfflineSnapshot(state, {ownerId: 'fixture', generation: 'gen-1'}),
    display: async () => displayView(state),
    profileSettings: async (_, day) => profileSettingsView(state, day),
    targets: async (_, day) => targetView(state, day),
    targetPolicies: async (_, day) => targetPolicyView(state, day, {today}),
    previewTargetPolicy: async (_, input) => previewTargetPolicy(state, input, {today}),
    fasting: async (_, input) => fastingView(state, clock, input),
    repeats: async (_, day) => repeatView(state, day),
    reminders: async () => ({...pushStatus(), schedules: [], groups: [], weightMetrics: [], recent: []}),
    pushConnection: async () => pushStatus(),
    subscribePush: async () => {
      pushConnected = true;
      return {deviceId: 'a'.repeat(36), ...pushStatus()};
    },
    unsubscribePush: async () => {
      pushConnected = false;
      return pushStatus();
    },
    library: async () => libraryView(state),
    favorites: async () => favoriteView(state),
    recordOptions: async () => ({date: today, groups: state.settings.groups, biometrics: []}),
    exerciseCatalog: async () => ({categories: []}),
    libraryItem: async (_, kind, id, entryId) =>
      libraryItem(state, kind, state[kind + 's'].find(r => r.id === id), state.entries.find(r => r.id === entryId)),
    previewDiary: async (_, payload) => {
      const result = previewDiaryItem(state, payload);
      return {...result, energy: {value: result.nutrition.totals.calories, unit: 'kcal'}};
    },
    dashboard: async (_, day) => dashboardView(state, {date: day}, clock),
    charts: async (_, input) => chartSurfaceView(state, input, clock),
    nutritionReport: async (_, input) => reportView(state, input, clock),
    snapshots: async () => ({items: []}),
    catalogFoodDetails: (_,ids)=>repository.catalogFoodDetails(ids),
    catalogNutritionPack: async(_,etag)=>{
      if(!pack)throw Object.assign(Error('Fixture has no pack'),{code:404});
      return {...pack,bytes:pack.etag===etag?null:pack.bytes};
    },
    catalogSearchIndex: async () => ({
      version: 1,
      generation: 'cat-1',
      datasets: [{id: 'usda-foundation', name: 'USDA Foundation'}],
      sources: [{datasetId: 'usda-foundation', dataset: 'USDA Foundation', provider: 'usda', name: 'USDA Foundation'}],
      categories: ['usda-category:09'],
      rows: [
        ['usda:fixture:71', 'Apple, raw', '100 g', 0, 0, 0, 'fruit'],
        ['usda:fixture:72', 'Banana, raw', '100 g', 0, 0, 0, 'fruit'],
      ],
    }),
    workspaceCommand: async (_, input) => {
      const resolved=captureActionFoods(state,{type:input.type,payload:input.payload},new Map([catalogFood,banana].map(f=>[f.id,f])));
      const saved=applyWorkspaceCommand(state,resolved);
      return {...saved,revision:digest(state)};
    },
    analyzePhoto: async (_, input) => {
      const photo = await normalizePhoto(input.image);
      const analysis = {observations: [{description:'Oats', preparation:'Cooked', uncertainty:''}], notes:''};
      return {
        photo: {id: photo.id, dataUrl: photo.dataUrl},
        reviewToken: signPhotoReview({owner:'fixture', photoId:photo.id, analysis}, {secret:reviewSecret}),
        suggestions: [
          {
            kind: 'observation',
            description: 'Oats',
            observationIndex: 0,
            portionEstimate: {grams: 100},
            selection: {id: 'oats', kind: 'food'},
            candidates: [{ref: {id: 'oats', kind: 'food'}, name: 'Fixture Oats', grams: 100}],
            preview: {
              version: 1,
              nutrition: previewDiaryItem(state, {date: today, time: '12:00', group: 'Lunch', foodId: 'oats', quantity: 100, unit: 'g'}).nutrition,
              energy: {value: 200, unit: 'kcal'},
            },
          },
        ],
      };
    },
    savePhoto: async (_, input, _signal, {reviewSavedAt}) => {
      verifyPhotoReview(input.reviewToken, {owner:'fixture', photoId:input.photo.id, secret:reviewSecret, reviewSavedAt});
      for (const row of input.rows ?? []) {
        act(state, 'entry.add', {
          date: input.date,
          time: input.time,
          group: input.group,
          foodId: row.foodId,
          ...(row.quantity !== undefined ? {quantity: row.quantity, unit: row.unit} : {amount: row.amount ?? 1}),
        });
      }
      return {revision: digest(state)};
    },
  };

  const vendor = new Map((await barcodeAssets()).map(a => ['/' + a.path, a]));
  const root = resolve('public');
  const assets = {
    get(path) {
      if (vendor.has(path)) return vendor.get(path);
      const file = resolve(root, '.' + (path === '/diary' ? '/diary.html' : path));
      const ext = extname(file);
      if ((file.startsWith(root + '/') || file.startsWith(root + '\\')) && existsSync(file) && ['.html', '.js', '.mjs', '.css', '.svg', '.woff2'].includes(ext)) {
        return {
          body: readFileSync(file),
          type:
            ext === '.html'
              ? 'text/html'
              : ext === '.css'
                ? 'text/css'
                : ext === '.svg'
                  ? 'image/svg+xml'
                  : ext === '.woff2'
                    ? 'font/woff2'
                    : 'text/javascript',
        };
      }
    },
  };

  let base;
  let handle;
  const server = createServer(async (req, res) => {
    try {
      const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
      const chunks = [];
      if (req.method !== 'GET') {
        for await (const chunk of req) chunks.push(chunk);
      }
      if (pathname.startsWith('/api/')) {
        apiHits.push({method: req.method, path: pathname});
        if (apiDelayMs > 0) await new Promise(r => setTimeout(r, apiDelayMs));
      } else {
        staticHits.push(pathname);
      }
      if (res.destroyed) return;
      const response = await handle(
        new Request(base + req.url, {
          method: req.method,
          headers: req.headers,
          ...(req.method === 'GET' ? {} : {body: Buffer.concat(chunks)}),
        }),
      );
      if (res.destroyed) return;
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch {
      if (!res.destroyed && !res.headersSent) res.writeHead(500).end();
    }
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = 'http://127.0.0.1:' + server.address().port;
  handle = createWebHandler({config: {origin: base}, service, assets});

  const browser = await chromium.launch({executablePath: CHROME_EXECUTABLE, headless: true});
  const context = await browser.newContext({
    viewport: {width: 412, height: 915},
    isMobile: true,
    hasTouch: true,
    extraHTTPHeaders: {Cookie: '__Host-nourishing_session=fixture'},
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));

  return {
    page,
    base,
    today,
    errors,
    apiHits,
    staticHits,
    pushPublicKey,
    pushEndpoint,
    isPushConnected: () => pushConnected,
    changePack:async(mode)=>{
      const next=await makePack('cat-2',64);
      pack=mode==='truncated'?{...next,bytes:next.bytes.subarray(0,-17)}:next;
    },
    setApiDelay(ms) {
      apiDelayMs = ms;
    },
    close: async () => {
      await browser.close();
      server.closeAllConnections();
      await new Promise(r => server.close(r));
    },
  };
}

test('startup asset waterfall and bundle size stay within responsiveness budgets', async () => {
  const jsBundle = readFileSync(resolve('public/diary-bundle.js'));
  const cssBundle = readFileSync(resolve('public/diary-bundle.css'));
  const jsGzipBytes = gzipSync(jsBundle).byteLength;
  const cssGzipBytes = gzipSync(cssBundle).byteLength;
  assert.ok(jsGzipBytes <= 1_500_000, `diary-bundle.js gzip (${jsGzipBytes} B) exceeded 1.5 MB budget`);
  assert.ok(cssGzipBytes <= 100_000, `diary-bundle.css gzip (${cssGzipBytes} B) exceeded 100 KB budget`);

  const f = await createFixture();
  try {
    const pageJs = [];
    const pageCss = [];
    f.page.on('request', req => {
      const p = new URL(req.url()).pathname;
      if (/\.m?js$/.test(p) && p !== '/sw.js' && p !== '/offline-assets.js') pageJs.push(p);
      if (p.endsWith('.css')) pageCss.push(p);
    });
    await f.page.goto(f.base + '/diary');
    await f.page.locator('.md-diary').waitFor();
    assert.ok(pageJs.length <= 5, `Expected <= 5 startup JS requests, got ${pageJs.length}: ${pageJs.join(', ')}`);
    assert.ok(pageCss.length <= 5, `Expected <= 5 startup CSS requests, got ${pageCss.length}: ${pageCss.join(', ')}`);
    assert.deepEqual(f.errors, []);
  } finally {
    await f.close();
  }
});

test('Search Food prepares a page of source foods and reopens their complete nutrient preview offline',async()=>{
  const fixture=await createFixture();
  const {page,base,apiHits}=fixture;
  try{
    await page.goto(base+'/diary');
    await page.locator('.md-diary').waitFor();
    let ready=false;
    for(let i=0;i<100&&!ready;i++){
      ready=await page.evaluate(async()=>{
        const result=await (await import('/local-search.js')).localFoodSearch(new URLSearchParams());
        return Boolean(result?.items.some(row=>row.id==='usda:fixture:71'));
      });
      if(!ready)await page.waitForTimeout(100);
    }
    assert.ok(ready,'The public search index and account snapshot are present');
    assert.equal(apiHits.filter(hit=>hit.path==='/api/catalog/food-details').length,0);
    await page.locator('#add-food').click();
    const prepared=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/catalog/food-details');
    await page.locator('[data-am="select"][data-id="food"]').click();
    const response=await prepared;
    assert.equal(response.status(),200);
    const path=new URL(response.url()).pathname+new URL(response.url()).search;
    assert.equal(new URL(response.url()).searchParams.getAll('id').length,2);
    await page.waitForFunction(async path=>{
      const cached=await (await import('/device-cache.js')).readDeviceCache(path);
      return cached.value?.foods.some(food=>food.id==='usda:fixture:71');
    },path);
    const apple=page.locator('.mfs-result[data-id="usda:fixture:71"]');
    await apple.click();
    await page.locator('[data-mf-energy]').filter({hasText:'52'}).waitFor();
    // The item requires the complete source (including portions and credits).
    assert.match(await page.locator('[data-mf-source]').textContent(),/Fixture source credit/);
    const amount=id=>page.locator('[data-mf-nutrient="'+id+'"] .mf-amount');
    assert.match(await amount('potassium').textContent(),/^107 \/ /);
    assert.match(await amount('sodium').textContent(),/^0 \/ /);
    assert.match(await amount('vitaminC').textContent(),/^\u2014 \/ /);
    await page.locator('[data-quantity-unit]').selectOption('portion:slice');
    await page.locator('[data-mf-energy]').filter({hasText:'13'}).waitFor();
    await page.locator('[data-action="picker-back"]').click();
    await page.locator('[data-mfs="close"]').click();
    await page.context().setOffline(true);
    await page.locator('#add-food').click();
    await page.locator('[data-am="select"][data-id="food"]').click();
    await apple.click();
    await page.locator('[data-mf-energy]').filter({hasText:'52'}).waitFor();
    assert.equal(apiHits.filter(hit=>hit.path==='/api/catalog/food-details').length,1);
    assert.equal(apiHits.filter(hit=>['/api/library/item','/api/diary/preview'].includes(hit.path)).length,0);
    assert.deepEqual(fixture.errors,[]);
  }finally{await fixture.close();}
});

test('Add to Diary preserves the canonical food on online save and offline replay from the installed catalog',async()=>{
  const f=await createFixture({nutritionPack:true}),{page,base}=f;
  try{
    await page.goto(base+'/diary');await page.locator('.md-diary').waitFor();
    const snapshot=async()=> (await page.request.get(base+'/api/offline')).json();
    let ready=false;
    for(let i=0;i<100&&!ready;i++){
      ready=await page.evaluate(async()=> (await import('/local-catalog-nutrition.js')).hasCatalogNutrition('cat-1'));
      if(!ready)await page.waitForTimeout(100);
    }
    assert.ok(ready);
    await page.evaluate(()=>import('/offline-store.js').then(()=>true));
    for(const [id,energy,offline] of [['usda:fixture:71','52',false],['usda:fixture:72','89',true]]){
      if(offline)await page.context().setOffline(true);
      await page.locator('#add-food').click();await page.locator('[data-am="select"][data-id="food"]').click();
      await page.locator('.mfs-result[data-id="'+id+'"]').click();
      await page.locator('[data-mf-energy]').filter({hasText:energy}).waitFor();
      await page.locator('.mf-form [type=submit]').click();
      await page.locator('#sheet').waitFor({state:'hidden'});
      if(offline){
        const pending=await page.evaluate(async()=>(await (await import('/offline-store.js')).readWriteCopy()).pending);
        assert.equal(pending.length,1);
        assert.equal(pending[0].transport.body.payload.foodId,id);
        assert.equal(pending[0].projection.foods[0].source.recordLocator,undefined);
        await page.context().setOffline(false);
      }
      let saved,entries;
      for(let i=0;i<100;i++){
        const {state}=await snapshot();
        entries=state.entries.filter(row=>row.foodId===id);
        saved=state.foods.find(row=>row.id===id);
        if(saved&&entries.length)break;
        await page.waitForTimeout(100);
      }
      assert.equal(entries.length,1);assert.equal(entries[0].amount,1);
      assert.equal(saved.dataQuality,'Canonical analysis notes');assert.deepEqual(saved.source.recordLocator,{fdcId:offline?72:71});
      assert.equal(saved.nutrients.sodium,0);assert.equal(saved.nutrients.calories,Number(energy));
    }
    assert.equal(f.apiHits.filter(hit=>['/api/catalog/food-details','/api/library/item','/api/diary/preview'].includes(hit.path)).length,0);
  }finally{await f.close();}
});

test('installed catalog opens untouched foods offline and retains its generation through a truncated replacement',async()=>{
  const f=await createFixture({nutritionPack:true}),{page,base}=f;
  try{
    await page.goto(base+'/diary');await page.locator('.md-diary').waitFor();
    let ready=false;
    for(let i=0;i<100&&!ready;i++){
      ready=await page.evaluate(async()=> (await import('/local-catalog-nutrition.js')).hasCatalogNutrition('cat-1'));
      if(!ready)await page.waitForTimeout(100);
    }
    assert.ok(ready,'The Diary background download committed the catalog');
    const validate=()=>page.evaluate(async()=> (await import('/local-catalog-nutrition.js')).warmCatalogNutrition({force:true}));
    const unchanged=page.waitForResponse(r=>r.url().endsWith('/api/catalog/nutrition-pack')&&r.status()===304);
    assert.equal(await validate(),'cat-1');await unchanged;
    await page.reload();await page.locator('.md-diary').waitFor();
    await page.context().setOffline(true);
    await page.locator('#add-food').click();await page.locator('[data-am="select"][data-id="food"]').click();
    for(const [id,energy] of [['usda:fixture:72','89'],['usda:fixture:71','52'],['oats','200']]){
      await page.locator('.mfs-result[data-id="'+id+'"]').click();
      await page.locator('[data-mf-energy]').filter({hasText:energy}).waitFor();
      await page.locator('[data-action="picker-back"]').click();
    }
    assert.equal(f.apiHits.filter(hit=>['/api/catalog/food-details','/api/library/item','/api/diary/preview'].includes(hit.path)).length,0);
    await page.context().setOffline(false);
    await f.changePack('truncated');assert.equal(await validate(),null);
    const apple=gen=>page.evaluate(async generation=>(await (await import('/local-catalog-nutrition.js')).localCatalogNutritionFood('usda:fixture:71',generation))?.nutrients.calories,gen);
    assert.equal(await apple('cat-1'),52);
    await f.changePack('valid');assert.equal(await validate(),'cat-2');
    assert.equal(await apple('cat-1'),undefined);assert.equal(await apple('cat-2'),64);
    assert.deepEqual(f.errors,[]);
  }finally{await f.close();}
});

test('the narrow Add Menu keeps its width while the symbol font loads', async () => {
  const fixture = await createFixture();
  const {page} = fixture;
  let releaseFont;
  const hold = new Promise(resolve => { releaseFont = resolve; });
  try {
    await page.setViewportSize({width: 320, height: 650});
    await page.route('**/add-menu-symbols.woff2*', async route => {
      await hold;
      await route.continue();
    });
    await page.goto(fixture.base + '/diary');
    await page.locator('.md-diary').waitFor();
    await Promise.all([
      page.waitForRequest('**/add-menu-symbols.woff2*'),
      page.locator('#add-food').click(),
    ]);
    const dialog = page.locator('.am-sheet');
    await dialog.locator('[data-am=edit]').click();
    const geometry = () => dialog.evaluate(node => ({
      width: node.clientWidth,
      content: node.scrollWidth,
      loaded: document.fonts.check('24px "Nourishing Add Symbols"'),
    }));
    assert.deepEqual(await geometry(), {width: 320, content: 320, loaded: false});
    releaseFont();
    await page.evaluate(() => document.fonts.ready);
    assert.deepEqual(await geometry(), {width: 320, content: 320, loaded: true});
  } finally {
    releaseFont();
    await fixture.close();
  }
});

test('core Diary, Photo Log, and More interactions respond instantly under 1500ms API latency', {timeout: 45000}, async () => {
  const f = await createFixture();
  try {
    const {page} = f;
    await page.goto(f.base + '/diary');
    await page.locator('.md-record').filter({hasText: 'Fixture Oats'}).waitFor();

    // Wait for background warmup (warmDeviceViews + offline snapshot sync) to populate IndexedDB.
    let warmed = false;
    for (let i = 0; i < 100 && !warmed; i++) {
      warmed = await page.evaluate(async today => {
        const store = await import('/offline-store.js');
        const copy = await store.offlineCopy();
        const cache = await import('/device-cache.js');
        const display = await cache.readDeviceCache('/api/display');
        const library = await cache.readDeviceCache('/api/library');
        const dashboard = await cache.readDeviceCache('/api/dashboard?date=' + today);
        const fasting = await cache.readDeviceCache('/api/fasting?limit=25');
        const search = await import('/local-search.js');
        const localAll = await search.localFoodSearch(new URLSearchParams({category: 'all', sort: 'best', offset: '0', limit: '25'}));
        return Boolean(copy?.snapshot?.state && display.value && library.value && dashboard.value && fasting.value?.history && localAll?.items?.length);
      }, f.today);
      if (!warmed) await new Promise(r => setTimeout(r, 100));
    }
    assert.ok(warmed, 'Background warmup did not populate IndexedDB within 10s');

    // Enable 1500ms artificial API latency — any UI that waits on the network will fail the < 800ms budget.
    const API_DELAY_MS = 1500;
    const UI_BUDGET_MS = 800;
    f.setApiDelay(API_DELAY_MS);
    const hitsBefore = f.apiHits.length;

    const timed = async (label, fn) => {
      const hitStart = f.apiHits.length;
      const start = performance.now();
      await fn();
      const elapsed = Math.round(performance.now() - start);
      const calls = f.apiHits.slice(hitStart).map(h => `${h.method} ${h.path}`);
      assert.ok(
        elapsed < UI_BUDGET_MS,
        `${label} took ${elapsed}ms (budget < ${UI_BUDGET_MS}ms under ${API_DELAY_MS}ms API delay; API calls: ${calls.join(', ') || 'none'})`,
      );
      return elapsed;
    };

    // 1. Open Diary item: local-first open + local nutrient preview (0 blocking network calls).
    await timed('Open Diary entry + nutrients', async () => {
      await page.locator('.md-record').filter({hasText: 'Fixture Oats'}).click();
      await page.locator('[data-mf-energy]').filter({hasText: '200'}).waitFor();
    });
    const openHits = f.apiHits.slice(hitsBefore).filter(h => h.path === '/api/library/item' || h.path === '/api/diary/preview');
    assert.equal(openHits.length, 0, `Expected 0 blocking item/preview API calls, got: ${JSON.stringify(openHits)}`);

    // 2. Delete Diary entry: closes immediately and removes row from Diary without waiting for 1500ms API.
    await timed('Delete Diary entry', async () => {
      await page.locator('.mf-menu > summary').click();
      await page.getByRole('button', {name: 'Delete Entry', exact: true}).click();
      await page.locator('#sheet').waitFor({state: 'hidden'});
      await page.waitForFunction(() => document.querySelectorAll('.md-record').length === 0);
    });

    // 3. Open More -> Display right after a Diary write (scoped cache must keep Display warm!).
    await timed('Open More -> Display after Diary write', async () => {
      await page.locator('#settings-tab').click();
      await page.locator('[data-more-open="display"]').click();
      await page.locator('[data-display-open="theme"]').waitFor();
    });

    // 4. Open Foods tab from cache.
    await timed('Switch to Foods tab', async () => {
      await page.locator('#foods-tab').click();
      await page.locator('[data-action="recipe-import"]:enabled').waitFor();
    });

    // 5. Open Discover tab from cache.
    await timed('Switch to Discover tab', async () => {
      await page.locator('#discover-tab').click();
      await page.locator('.cloud-dashboard').waitFor();
    });

    // 6. Photo Log opened from Discover -> Add to Diary returns straight to Diary with new item at 0ms.
    f.setApiDelay(0); // Photo analyze is intentionally server-bound (Gemini); test Add to Diary under 1500ms delay.
    await page.locator('#add-food').click();
    await page.getByRole('button', {name: /photo/i}).first().click();
    for (const input of ['[data-photo-camera]', '[data-photo-gallery]']) {
      await page.locator(input).dispatchEvent('cancel', {bubbles: true, cancelable: false});
      assert.ok(await page.locator('.photo-entry-camera [data-mpc=shutter]').isVisible(), 'cancelling the file picker keeps Photo Log open');
    }
    await page.locator('[data-photo-gallery]').setInputFiles({
      name: 'meal.png',
      mimeType: 'image/png',
      buffer: Buffer.from(TINY_PNG.split(',')[1], 'base64'),
    });
    await page.locator('.photo-macros').filter({hasText: '200 kcal'}).waitFor();

    f.setApiDelay(API_DELAY_MS);
    await timed('Photo Log Add to Diary returns to Diary instantly', async () => {
      await page.getByRole('button', {name: 'Add to diary', exact: true}).click();
      await page.locator('#sheet').waitFor({state: 'hidden'});
      await page.locator('.md-diary').waitFor();
      await page.locator('.md-record').filter({hasText: 'Fixture Oats'}).waitFor();
    });

    // 7. + -> Search Food (All, Common, and live typing) runs 100% locally in < 800ms with 0 /api/food-search calls.
    const searchHitsBefore = f.apiHits.length;
    await timed('Open Search Food (All)', async () => {
      await page.locator('#add-food').click();
      await page.locator('.am-sheet [data-am="select"][data-id="food"]').click();
      await page.locator('.mfs-result').filter({hasText: 'Apple, raw'}).waitFor();
    });
    await timed('Switch Search Food to Common tab', async () => {
      await page.locator('[data-mfs-category="common"]').click();
      await page.locator('.mfs-result').filter({hasText: 'Banana, raw'}).waitFor();
    });
    await timed('Type search query in Search Food', async () => {
      await page.locator('#food-search').fill('apple');
      await page.locator('.mfs-result').filter({hasText: 'Apple, raw'}).waitFor();
    });
    const foodSearchCalls = f.apiHits.slice(searchHitsBefore).filter(h => h.path === '/api/food-search');
    assert.equal(foodSearchCalls.length, 0, `Expected 0 /api/food-search calls, got: ${JSON.stringify(foodSearchCalls)}`);
    await page.locator('[data-mfs="close"]').click();
    await page.locator('#sheet').waitFor({state: 'hidden'});

    // 8. Switching days in Diary (< Previous Day, then > Next Day) renders in < 800ms under 1500ms API latency.
    const initialDate = await page.locator('#diary-date').getAttribute('data-date');
    await timed('Switch to Previous Day in Diary', async () => {
      await page.locator('[data-action="prev-day"]').click();
      await page.waitForFunction(prev => document.querySelector('#diary-date')?.getAttribute('data-date') !== prev, initialDate);
    });
    await timed('Switch back to Today in Diary', async () => {
      await page.locator('[data-action="next-day"]').click();
      await page.waitForFunction(orig => document.querySelector('#diary-date')?.getAttribute('data-date') === orig, initialDate);
    });

    // 9. Discover -> Dashboard first card switch (Consumed <-> Remaining) and Dashboard Settings toggles run in < 800ms under 1500ms API latency.
    await timed('Switch to Discover tab', async () => {
      await page.locator('#discover-tab').click();
      await page.locator('.dc-summary').waitFor();
    });
    await timed('Switch Dashboard summary card to Remaining average', async () => {
      await page.locator('[data-discover="switch-report"]').click();
      await page.locator('.dc-summary-caption').filter({hasText: 'Remaining average'}).waitFor();
    });
    await timed('Switch Dashboard summary card back to Consumed average', async () => {
      await page.locator('[data-discover="switch-report"]').click();
      await page.locator('.dc-summary-caption').filter({hasText: 'Consumed average'}).waitFor();
    });
    const from14 = new Date(Date.parse(f.today + 'T12:00:00Z') - 13 * 86400000).toISOString().slice(0, 10);
    const expected14 = `${from14} - ${f.today}`;
    await timed('Change Dashboard report summary date range to Last 14 days instantly', async () => {
      await page.locator('[data-discover="report-period"]').click();
      await page.locator('#sheet [name="range"]').selectOption('14');
      await page.locator('#sheet .primary').click();
      await page.locator('#sheet').waitFor({state: 'hidden'});
      await page.locator('[data-discover="report-period"]').filter({hasText: expected14}).waitFor();
    });
    await timed('Dashboard summary date range persists across view switch', async () => {
      await page.locator('[data-discover="switch-report"]').click();
      await page.locator('.dc-summary-caption').filter({hasText: 'Remaining average'}).waitFor();
      assert.ok((await page.locator('[data-discover="report-period"]').textContent()).includes(expected14));
      await page.locator('[data-discover="switch-report"]').click();
      await page.locator('.dc-summary-caption').filter({hasText: 'Consumed average'}).waitFor();
    });
    let initialNews, initialEnergy;
    await timed('Toggle Dashboard Settings switches instantly without disabling controls', async () => {
      await page.getByRole('button', {name: 'Dashboard Settings', exact: true}).click();
      const news = page.locator('[data-pref="newsVisible"]');
      const energy = page.locator('[data-widget="energy"]');
      await news.waitFor();
      initialNews = await news.isChecked();
      initialEnergy = await energy.isChecked();
      await news.click();
      assert.equal(await energy.isDisabled(), false, 'Toggling one switch must not grey out other controls');
      await energy.click();
      assert.equal(await news.isChecked(), !initialNews);
      assert.equal(await energy.isChecked(), !initialEnergy);
    });
    await timed('Close and reopen Dashboard Settings retaining toggled state', async () => {
      const news = page.locator('[data-pref="newsVisible"]');
      const energy = page.locator('[data-widget="energy"]');
      await page.locator('#sheet [data-close]').click();
      await page.locator('#sheet').waitFor({state: 'hidden'});
      await page.getByRole('button', {name: 'Dashboard Settings', exact: true}).click();
      await news.waitFor();
      assert.equal(await news.isChecked(), !initialNews, 'Reopening Dashboard Settings must keep toggled news state');
      assert.equal(await energy.isChecked(), !initialEnergy, 'Reopening Dashboard Settings must keep toggled energy state');
      await page.locator('#sheet [data-close]').click();
      await page.locator('#sheet').waitFor({state: 'hidden'});
    });

    // 10. Cold-cache Discover tabs (after clearing response cache while keeping local snapshot, like reopening after update) render in < 800ms under 1500ms API latency.
    await page.evaluate(async () => {
      const {invalidateDeviceCachePaths} = await import('/device-cache.js');
      await invalidateDeviceCachePaths(
        path => /^\/api\/(?:dashboard|charts|nutrition-report|snapshots|display|profile-settings|target-policies|fasting|repeats)(?:\?|$)/.test(path),
      );
    });
    const settleDiscover = () => page.waitForFunction(() => !document.documentElement.classList.contains('discover-transition'));
    await settleDiscover();
    await timed('Cold-cache Discover -> Charts opens from local snapshot', async () => {
      await page.locator('[data-tab="charts"]').click();
      await page.locator('[data-manage]').waitFor();
    });
    await settleDiscover();
    await timed('Cold-cache Discover -> Report opens from local snapshot', async () => {
      await page.locator('[data-tab="report"]').click();
      await page.locator('.mobile-report-toolbar').waitFor();
    });
    await settleDiscover();
    await timed('Cold-cache Discover -> Snapshots opens from local snapshot', async () => {
      await page.locator('[data-tab="snapshots"]').click();
      await page.locator('[data-snapshot-add]').waitFor();
    });
    await settleDiscover();
    await timed('Cold-cache Discover -> Dashboard opens from local snapshot', async () => {
      await page.locator('[data-tab="dashboard"]').click();
      await page.locator('.dc-summary').waitFor();
      assert.ok((await page.locator('[data-discover="report-period"]').textContent()).includes(expected14));
    });

    // 11. Cold-cache More menus (Account, Profile, Display, Targets, Fasting) all open in < 800ms under 1500ms API latency.
    await timed('Open More -> Account without blocking on /api/display', async () => {
      await page.locator('#settings-tab').click();
      await page.locator('[data-more-open="account"]').click();
      await page.locator('[data-account-edit="name"]').waitFor();
    });

    // 12. Account -> Edit Name saves locally in < 800ms (no "Saving..." hang, no redundant "Saved." banner) and syncs silently in background.
    await timed('Account -> Edit Name saves and closes immediately under 1500ms latency', async () => {
      await page.locator('[data-account-edit="name"]').click();
      const dialog = page.locator('.account-edit-dialog');
      await dialog.getByLabel('Name', {exact: true}).fill('Instant Name');
      await dialog.getByRole('button', {name: 'Save', exact: true}).click();
      await dialog.waitFor({state: 'detached'});
      await page.locator('[data-account-edit="name"]').filter({hasText: 'Instant Name'}).waitFor();
    });
    assert.equal(
      (await page.locator('.account-surface #notice').textContent()).trim(),
      '',
      'Routine account name edit must not show an unnecessary Saved banner',
    );

    // 13. More -> Account -> Notifications toggles ON and OFF instantly under 1500ms API latency and syncs silently in background.
    await page.evaluate(({publicKey, endpoint}) => {
      let subscription = null;
      Object.defineProperty(window, 'Notification', {
        configurable: true,
        value: {permission: 'granted', requestPermission: async () => 'granted'},
      });
      Object.defineProperty(window, 'PushManager', {configurable: true, value: class {}});
      const manager = {
        getSubscription: async () => subscription,
        subscribe: async options => {
          subscription = {
            endpoint,
            options,
            toJSON: () => ({endpoint, expirationTime: null, keys: {p256dh: publicKey, auth: 'synthetic'}}),
            unsubscribe: async () => {
              subscription = null;
              return true;
            },
          };
          return subscription;
        },
      };
      Object.defineProperty(navigator, 'serviceWorker', {
        configurable: true,
        value: {getRegistration: async () => ({active: {state: 'activated'}, pushManager: manager})},
      });
    }, {publicKey: f.pushPublicKey, endpoint: f.pushEndpoint});
    await timed('Open More -> Account -> Notifications and toggle ON instantly under 1500ms latency', async () => {
      await page.locator('[data-more-open="notifications"]').click();
      const toggle = page.getByRole('switch', {name: 'Allow Notifications', exact: true});
      await toggle.waitFor();
      await toggle.click();
      assert.equal(await toggle.isChecked(), true);
      assert.equal(await toggle.isDisabled(), false, 'Allow Notifications switch must not disable while syncing');
    });
    await timed('Leave and reopen Notifications retaining pending ON state instantly', async () => {
      await page.locator('[data-more-back]').click();
      await page.locator('[data-more-open="notifications"]').click();
      const toggle = page.getByRole('switch', {name: 'Allow Notifications', exact: true});
      await toggle.waitFor();
      assert.equal(await toggle.isChecked(), true);
      assert.equal(await toggle.isDisabled(), false);
    });
    f.setApiDelay(0);
    await page.evaluate(async () => {
      await (await import('/reminders.js')).waitForPushSync();
    });
    assert.equal(f.isPushConnected(), true, 'Background push subscribe synced to server');
    f.setApiDelay(API_DELAY_MS);
    await timed('Toggle Notifications OFF instantly under 1500ms latency', async () => {
      const toggle = page.getByRole('switch', {name: 'Allow Notifications', exact: true});
      await toggle.click();
      assert.equal(await toggle.isChecked(), false);
      assert.equal(await toggle.isDisabled(), false, 'Allow Notifications switch must stay enabled when turning off');
    });
    await page.locator('[data-more-back]').click();
    await page.locator('[data-more-back]').click();
    assert.equal(await page.locator('.mm-identity').textContent(), 'Instant Name');

    await timed('Cold-cache More -> Profile opens from local snapshot', async () => {
      await page.locator('[data-more-open="profile"]').click();
      await page.locator('.profile-card').waitFor();
    });
    await page.locator('[data-more-back]').click();
    await timed('Cold-cache More -> Display opens from local snapshot', async () => {
      await page.locator('[data-more-open="display"]').click();
      await page.locator('[data-display-open="theme"]').waitFor();
    });
    await page.locator('[data-more-back]').click();
    await timed('Cold-cache More -> Targets -> Energy Expenditure opens from local snapshot', async () => {
      await page.locator('[data-more-open="targets"]').click();
      await page.locator('[data-mt-open="expenditure"]').click();
      await page.locator('[data-mee-ready]').waitFor();
    });
    await page.locator('[data-mt-back]').click();
    await timed('Cold-cache More -> Targets -> Macro & Energy opens from local snapshot', async () => {
      await page.locator('[data-mt-open="macros"]').click();
      await page.locator('[data-mte-ready]').waitFor();
    });
    await page.locator('[data-mt-back]').click();
    await page.locator('[data-mt-back]').click();
    await timed('Cold-cache More -> Fasting opens from local snapshot', async () => {
      await page.locator('[data-more-open="fasting"]').click();
      await page.locator('[data-fast-section="history"]').waitFor();
    });

    // Wait for background account update and notification unsubscribe to reach the server asynchronously.
    f.setApiDelay(0);
    await page.evaluate(async () => {
      await (await import('/background-writes.js')).flushBackgroundWrites();
      await (await import('/reminders.js')).waitForPushSync();
    });
    assert.ok(f.apiHits.some(h => h.method === 'POST' && h.path === '/api/account/update'), 'Queued account name synced in background');
    assert.equal(f.isPushConnected(), false, 'Background push unsubscribe synced to server');

    assert.deepEqual(f.errors, []);
  } finally {
    await f.close();
  }
});
