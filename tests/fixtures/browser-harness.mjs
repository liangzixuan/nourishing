import {createServer} from 'node:http';
import {existsSync, readFileSync} from 'node:fs';
import {extname, resolve, sep} from 'node:path';
import {chromium} from 'playwright-core';
import {CHROME_EXECUTABLE} from '../_chrome.mjs';
import {barcodeAssets} from '../../scripts/package-barcode-assets.mjs';
import {createWebHandler} from '../../server/http.mjs';
import {initialState, previewDiaryItem} from '../../server/domain/workspace.mjs';
import {offlineSnapshot as projectOfflineSnapshot} from '../../server/offline.mjs';
import {createDataRepository} from '../../server/data-repository.mjs';
import {createWorkspaceStore} from '../../server/workspace-store.mjs';
import {dashboardView} from '../../server/dashboard-view.mjs';
import {chartSurfaceView} from '../../server/dashboard-pinned-charts.mjs';
import {reportView, targetView} from '../../server/nutrition-views.mjs';
import {targetPolicyView, previewTargetPolicy} from '../../server/target-policy-view.mjs';
import {displayView} from '../../server/display-settings.mjs';
import {profileSettingsView} from '../../server/profile-settings.mjs';
import {fastingView} from '../../server/fasting.mjs';
import {repeatView} from '../../server/repeat-view.mjs';
import {libraryView, libraryItem} from '../../server/library-view.mjs';
import {favoriteView} from '../../server/library-extras.mjs';
import {diaryCalendarView} from '../../server/diary-calendar-view.mjs';
import {diaryToolsReview} from '../../server/diary-tools.mjs';
import {recordOptions, exerciseCatalogView} from '../../server/record-views.mjs';
import {coachView} from '../../server/coach-view.mjs';
import {digest} from '../../server/data-codec.mjs';
import {diaryStoreFixture} from './diary-store.mjs';
import {licenseNotices} from '../../public/more-source/license-notices.js';

const MIME_TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
};

let cachedBarcodeAssets = null;
async function loadBarcodeAssetMap() {
  if (!cachedBarcodeAssets) {
    cachedBarcodeAssets = new Map((await barcodeAssets()).map(asset => ['/' + asset.path, asset]));
  }
  return cachedBarcodeAssets;
}

export async function publicStaticAssets({extra = new Map(), includeLogin = false, rootPath = 'public'} = {}) {
  const publicRoot = resolve(rootPath);
  const vendor = await loadBarcodeAssetMap();
  const overrides = extra instanceof Map ? extra : new Map(Object.entries(extra));
  return {
    get(path) {
      if (overrides.has(path)) return overrides.get(path);
      if (vendor.has(path)) return vendor.get(path);
      if (includeLogin && path === '/login') return {type: 'text/html', body: '<!doctype html><title>Sign in</title>'};
      const mapped = path === '/' ? '/index.html' : path === '/diary' ? '/diary.html' : path;
      const file = resolve(publicRoot, '.' + mapped);
      const type = MIME_TYPES[extname(file)] ?? (licenseNotices.some(([, notice]) => notice === path) ? 'text/plain' : null);
      if (type && file.startsWith(publicRoot + sep) && existsSync(file)) {
        return {type, body: readFileSync(file)};
      }
    },
  };
}

export function createWorkspaceTestService({
  state = initialState(),
  ownerId = 'fixture',
  today = new Date().toLocaleDateString('en-CA'),
  clock = {now: new Date(), timeZone: 'UTC', asOf: new Date().toISOString()},
  mutableState = false,
  overrides = {},
} = {}) {
  const data = diaryStoreFixture(state, ownerId);
  const store = createWorkspaceStore(data.db, ownerId);
  const repository = createDataRepository(data.db, ownerId);
  let accountName = 'Fixture User';
  let pushConnected = false;
  const pushPublicKey = Buffer.alloc(65, 1).toString('base64url');
  const pushEndpoint = 'https://fcm.googleapis.com/fcm/send/harness-fixture';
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

  const currentState = () => (mutableState ? state : data.state());
  const service = {
    current: async () => ({
      id: ownerId,
      name: accountName,
      email: `${ownerId}@example.com`,
      emailVerified: true,
      profile: {timeZone: 'UTC', units: 'metric'},
    }),
    updateAccount: async (_, input) => {
      if (input.kind === 'name') accountName = input.name;
      return {ok: true, account: {id: ownerId, name: accountName, email: `${ownerId}@example.com`, emailVerified: true}};
    },
    readDiary: async (_, day) => (mutableState ? repository.diaryFromState(state, day, clock) : repository.diary(day, clock)),
    diaryCalendar: async (_, input) => diaryCalendarView(currentState(), input, clock),
    diaryToolsReview: async (_, input) => diaryToolsReview(currentState(), input),
    offlineSnapshot: () => (mutableState ? Promise.resolve(projectOfflineSnapshot(state, {ownerId, generation: 'gen-1'})) : store.offlineSnapshot()),
    offlineCommand: (_, input) => store.offlineCommand(input),
    display: async () => displayView(currentState()),
    profileSettings: async (_, day) => profileSettingsView(currentState(), day),
    targets: async (_, day) => targetView(currentState(), day),
    targetPolicies: async (_, day) => targetPolicyView(currentState(), day, {today}),
    previewTargetPolicy: async (_, input) => previewTargetPolicy(currentState(), input, {today}),
    fasting: async (_, input) => fastingView(currentState(), clock, input),
    repeats: async (_, day) => repeatView(currentState(), day),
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
    library: async () => libraryView(currentState()),
    favorites: async () => favoriteView(currentState()),
    libraryItem: async (_, kind, id, entryId) => {
      const s = currentState();
      return libraryItem(s, kind, s[kind + 's'].find(r => r.id === id), s.entries.find(r => r.id === entryId));
    },
    previewDiary: async (_, payload) => {
      const result = previewDiaryItem(currentState(), payload);
      return {...result, energy: {value: result.nutrition.totals.calories, unit: 'kcal'}};
    },
    recordOptions: async (_, day) => recordOptions(currentState(), day ?? today),
    exerciseCatalog: async () => exerciseCatalogView(),
    dashboard: async (_, day) => dashboardView(currentState(), {date: day}, clock),
    charts: async (_, input) => chartSurfaceView(currentState(), input, clock),
    nutritionReport: async (_, input) => reportView(currentState(), input, clock),
    snapshots: async () => ({items: []}),
    coachPreferences: async () => coachView(currentState(), clock),
    catalogSearchIndex: async () => ({version: 1, generation: 'harness', datasets: [], sources: [], categories: [], rows: []}),
    workspaceCommand: async (_, input) => store.command(input),
    ...overrides,
  };

  return {
    data,
    store,
    repository,
    clock,
    service,
    pushPublicKey,
    pushEndpoint,
    isPushConnected: () => pushConnected,
    setPushConnected: value => {
      pushConnected = value;
    },
  };
}

export async function startTestBrowserApp({
  service,
  assets,
  viewport = {width: 412, height: 915},
  colorScheme,
  isMobile = false,
  hasTouch = false,
  cookie = '__Host-nourishing_session=fixture',
  extraHTTPHeaders,
  timeout = 10000,
  csp = false,
  beforeRequest,
} = {}) {
  const resolvedAssets = assets ?? (await publicStaticAssets());
  const apiHits = [];
  const staticHits = [];
  let apiDelayMs = 0;
  let base;
  let handle;

  const server = createServer(async (req, res) => {
    try {
      const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
      if (beforeRequest) {
        const handled = await beforeRequest(req, res, {base, pathname});
        if (handled) return;
      }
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
  handle = createWebHandler({config: {origin: base}, service, assets: resolvedAssets});

  const browser = await chromium.launch({executablePath: CHROME_EXECUTABLE, headless: true});
  const headers = extraHTTPHeaders ?? (cookie ? {Cookie: cookie} : undefined);
  const context = await browser.newContext({
    viewport,
    ...(colorScheme ? {colorScheme} : {}),
    isMobile,
    hasTouch,
    ...(headers ? {extraHTTPHeaders: headers} : {}),
  });
  const page = await context.newPage();
  page.setDefaultTimeout(timeout);
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  if (csp) {
    await page.addInitScript(() => {
      window.csp = [];
      document.addEventListener('securitypolicyviolation', event => window.csp.push(event.violatedDirective));
    });
  }

  return {
    browser,
    context,
    page,
    base,
    errors,
    apiHits,
    staticHits,
    setApiDelay(ms) {
      apiDelayMs = ms;
    },
    async close() {
      await browser.close();
      server.closeAllConnections();
      await new Promise(r => server.close(r));
    },
  };
}
