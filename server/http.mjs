import {Readable} from 'node:stream';
import {captureServerError} from './sentry.mjs';
import {readSession, sessionContext} from './session-cookie.mjs';
import {DEFAULT_BODY_BYTES, fail, readBody} from './routes/shared.mjs';
import {registerAccountRoutes} from './routes/account.mjs';
import {registerDeletionRoutes} from './routes/deletion.mjs';
import {registerOfflineAndReminderRoutes} from './routes/offline-reminders.mjs';
import {registerHealthAndSharingRoutes} from './routes/health-sharing.mjs';
import {registerImportAndPhotoRoutes} from './routes/import-photo.mjs';
import {registerBackupAndLibraryRoutes} from './routes/backup-library.mjs';
import {registerDiaryAndReportRoutes} from './routes/diary-report.mjs';
import {registerRecordsAndCatalogRoutes} from './routes/records-catalog.mjs';

const SPA_PATHS = new Set(['/', '/login', '/register', '/forgot-password', '/reset-password', '/verify-email', '/account']);
const ALLOWED_METHODS = new Set(['GET', 'POST', 'PUT']);
const STATUS_CODES = new Set([400, 401, 403, 404, 405, 409, 413, 415, 429, 499, 502, 503, 504, 507]);

const CSP_HEADER =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";

const DEFAULT_MESSAGES = {
  400: 'Check your details or request a new link.',
  401: 'Please sign in. Check your email and password.',
  403: 'This action is not available.',
  404: 'Not found.',
  409: 'Your data changed. Please try again.',
  429: 'Too many attempts. Try again later.',
  503: 'Unable to connect. Please try again.',
};

const DEFAULT_CODES = {
  400: 'request.invalid',
  401: 'auth.required',
  403: 'request.forbidden',
  404: 'request.notFound',
  409: 'request.conflict',
  413: 'request.tooLarge',
  415: 'request.unsupportedMedia',
  429: 'request.rateLimited',
};

function buildRoutes() {
  const map = new Map();
  const add = (method, path, spec) => map.set(`${method} ${path}`, spec);
  registerAccountRoutes(add);
  registerDeletionRoutes(add);
  registerOfflineAndReminderRoutes(add);
  registerHealthAndSharingRoutes(add);
  registerImportAndPhotoRoutes(add);
  registerBackupAndLibraryRoutes(add);
  registerDiaryAndReportRoutes(add);
  registerRecordsAndCatalogRoutes(add);
  return map;
}

const ROUTES = buildRoutes();

function resolveErrorCode(error, path, status) {
  if (error.errorCode) return error.errorCode;
  if (path === '/api/auth/login' && status === 401) return 'auth.invalidCredentials';
  if (path === '/api/auth/register' && status === 409) return 'auth.accountExists';
  if (['/api/auth/reset', '/api/auth/verify'].includes(path) && [400, 401].includes(status)) return 'auth.invalidLink';
  return DEFAULT_CODES[status] ?? (status >= 500 ? 'request.unavailable' : 'request.failed');
}

function resolveErrorDetail(error) {
  if (typeof error.nutritionLabelCode === 'string') {
    const keys = ['field', 'nutrientId', 'percent', 'profileId', 'min', 'max'];
    return {
      kind: 'nutritionLabel',
      code: error.nutritionLabelCode,
      details: Object.fromEntries(keys.filter(key => Object.hasOwn(error.details ?? {}, key)).map(key => [key, error.details[key]])),
    };
  }
  if (typeof error.vitaminActivityCode === 'string') {
    return {kind: 'vitaminActivity', code: error.vitaminActivityCode};
  }
  return undefined;
}

function formatErrorResponse(error, path) {
  const status = STATUS_CODES.has(error.code) ? error.code : 503;
  const conflictMessage =
    path === '/api/auth/register'
      ? 'An account with these details already exists. Try signing in.'
      : DEFAULT_MESSAGES[409];
  const message = error.publicMessage ?? (status === 409 ? conflictMessage : DEFAULT_MESSAGES[status]) ?? 'Request failed.';
  const errorDetail = resolveErrorDetail(error);
  return {
    status,
    payload: {error: message, errorCode: resolveErrorCode(error, path, status), ...(errorDetail ? {errorDetail} : {})},
  };
}

function handleStaticOrHealth({req, path, assets, headers, json}) {
  if (req.method !== 'GET') return null;
  if (path === '/healthz') return json(200, {status: 'ok', service: 'nourishing-cloud-accounts'});
  // App launches may omit Strict cookies on navigation; same-origin fetch includes them.
  if (path === '/api/account/session-context') {
    return json(200, {sessionContext: sessionContext(readSession(req.headers.get('cookie') ?? ''))});
  }
  if (path.startsWith('/api/')) return null;
  const asset = assets.get(path) || (SPA_PATHS.has(path) ? assets.get('/') : undefined);
  if (!asset) fail(404, 'Not found.');
  headers.set('Content-Type', asset.type);
  const body =
    path === '/diary'
      ? String(asset.body).replace(
          '<head>',
          '<head><meta name="nourishing-session" content="' + sessionContext(readSession(req.headers.get('cookie') ?? '')) + '">',
        )
      : asset.body;
  return new Response(body, {headers});
}

function validateMethodAndHeaders(req, config) {
  if (!ALLOWED_METHODS.has(req.method)) fail(405, 'Method not allowed.');
  if (req.method === 'GET') return;
  if (req.headers.get('origin') !== config.origin) fail(403, 'Request origin not allowed.');
  if (req.headers.get('content-type')?.split(';')[0] !== 'application/json') fail(415, 'Use JSON.');
}

async function executeMatchedRoute({route, api, secret, req, url, headers, json}) {
  const photoStart = url.pathname === '/api/photos/analyze' ? performance.now() : null;
  if (route.auth === 'prebody') {
    if (!secret) fail(401, 'Please sign in.');
    await (api.authenticate ?? api.current)(secret);
  } else if (route.auth === 'secret' && !secret) {
    fail(401, 'Please sign in.');
  }
  if (route.noSearch && url.search) fail(400, route.noSearch);
  const authDone = photoStart === null ? null : performance.now();
  const body = req.method === 'GET' ? null : await readBody(req, route.maxBytes ?? DEFAULT_BODY_BYTES);
  if (photoStart !== null) headers.set('Server-Timing', `auth;dur=${Math.round(authDone - photoStart)}, body;dur=${Math.round(performance.now() - authDone)}`);
  return route.handler({api, secret, req, url, body, headers, json});
}

export function createWebHandler({config, service, serviceForRequest, assets = new Map()}) {
  return async req => {
    const headers = new Headers();
    headers.set('Cache-Control', 'no-store');
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('Referrer-Policy', 'no-referrer');
    headers.set('Content-Security-Policy', CSP_HEADER);
    const json = (status, value) => {
      headers.set('Content-Type', 'application/json; charset=utf-8');
      if (status === 200 && typeof value?.reviewToken === 'string') {
        headers.set('X-Nourishing-Review-Time', String(Date.now()));
      }
      return new Response(JSON.stringify(value), {status, headers});
    };

    let path = '';
    try {
      const url = new URL(req.url, config.origin);
      path = url.pathname;
      const staticResponse = handleStaticOrHealth({req, path, assets, headers, json});
      if (staticResponse) return staticResponse;

      validateMethodAndHeaders(req, config);
      const route = ROUTES.get(`${req.method} ${path}`);
      if (!route) fail(404, 'Not found.');

      const secret = readSession(req.headers.get('cookie') ?? '');
      const api = service ?? serviceForRequest(req);
      const runInScope = typeof api?.withRequest === 'function' ? fn => api.withRequest(fn) : fn => fn();
      return await runInScope(() => executeMatchedRoute({route, api, secret, req, url, headers, json}));
    } catch (error) {
      const {status, payload} = formatErrorResponse(error, path);
      if (status >= 500 && !STATUS_CODES.has(error.code)) {
        console.error('[http]', req.method, path, status, error?.stack ?? error?.message ?? error);
        void captureServerError(error, {service: 'web', method: req.method, path, status});
      }
      return json(status, payload);
    }
  };
}

export function createHandler(options) {
  const handle = createWebHandler(options);
  return async (req, res) => {
    const request = new Request(new URL(req.url, options.config.origin), {
      method: req.method,
      headers: req.headers,
      ...(['GET', 'HEAD'].includes(req.method) ? {} : {body: Readable.toWeb(req), duplex: 'half'}),
    });
    const response = await handle(request);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  };
}
