import {AsyncLocalStorage} from 'node:async_hooks';
import {createHash} from 'node:crypto';
import {Client, Functions, Account, Users, TablesDB, Storage, Permission, Role, Query} from 'node-appwrite';
import {createReminderScheduleStore} from './reminder-schedules-store.mjs';
import {createReminderDispatcher} from './reminder-schedules-dispatch.mjs';
import {createWebPushStore} from './web-push-store.mjs';
import {createFastingDispatcher} from './scheduler-dispatch.mjs';
import {createCsvImportStore} from './csv-import-store.mjs';
import {createAccountLifecycle} from './account-lifecycle.mjs';
import {createAccountDeletion} from './account-deletion.mjs';
import {AccountOperationClient, hasActiveAccountOperation, withinAccountOperation} from './account-operation-context.mjs';
import {validateNotePhotoAction} from './note-photos.mjs';
import {createBackupStore} from './backup-store.mjs';
import {backupReferences} from './backup.mjs';
import {reclaimActiveWorkspaceMedia} from './media-gc.mjs';
import {validateStoredPhoto} from './domain/photo-images.mjs';
import {loadCatalogIndex} from './catalog-index.mjs';
import {createDataRepository} from './data-repository.mjs';
import {createWorkspaceStore} from './workspace-store.mjs';
import {captureCalendar} from './domain/calendar.mjs';

const METHOD_POLICY = Symbol('nourishing.serviceMethodPolicy');

export function serviceMethod(fn, policy = {}) {
  return Object.defineProperty(fn, METHOD_POLICY, {value: Object.freeze(policy)});
}

export const independent = fn => serviceMethod(fn, {independent: true});
export const readOnly = fn => serviceMethod(fn, {readOnly: true});
export const mutatesReminders = (fn, extra = {}) => serviceMethod(fn, {reminders: true, ...extra});
export const getMethodPolicy = fn => fn?.[METHOD_POLICY] ?? {};

export const isPlainObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
export const hasExactKeys = (value, keys) =>
  isPlainObject(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
export const hasAllowedKeys = (value, allowed) =>
  isPlainObject(value) && Object.keys(value).every(key => allowed.includes(key));

export async function reviewedPhoto(value) {
  try {
    return await validateStoredPhoto(value);
  } catch (error) {
    if (error.status === 400) throw Object.assign(error, {code: 400, publicMessage: 'Choose a valid reviewed photo.'});
    throw error;
  }
}

export function mapViewError(error, statuses = [400, 404, 409]) {
  if (statuses.includes(error.status)) throw Object.assign(error, {code: error.status, publicMessage: error.message});
  throw error;
}

export function parseNotePhotoInput(input) {
  const invalid = () => {
    throw Object.assign(Error('Invalid note fields.'), {code: 400, publicMessage: 'Invalid note fields.'});
  };
  if (!hasExactKeys(input, ['requestId', 'revision', 'id', 'fields', 'photo'])) invalid();
  const supplied = input.photo;
  const photoKeys = supplied?.mode === 'replace' ? ['mode', 'id', 'dataUrl'] : ['mode'];
  if (!hasExactKeys(supplied, photoKeys)) invalid();
  const payload = {
    id: input.id,
    fields: input.fields,
    photo: {mode: supplied.mode, ...(supplied.mode === 'replace' ? {id: supplied.id} : {})},
  };
  const action = {type: 'note.photo.save', payload};
  validateNotePhotoAction(action);
  return {supplied, action};
}

export async function dispatchPostMutationJobs({config, key, accountId, policy, input}) {
  const scheduleChanged =
    typeof policy.scheduler === 'function' ? Boolean(policy.scheduler(input)) : Boolean(policy.scheduler);
  if (process.env.SCHEDULER_ENABLED === 'true' && scheduleChanged) {
    const queueClient = new Client().setEndpoint(config.endpoint).setProject(config.project).setKey(key);
    try {
      await createFastingDispatcher({db: new TablesDB(queueClient), functions: new Functions(queueClient)}).dispatch(accountId);
    } catch {
      console.warn('Fasting delivery remains queued for repair.');
    }
  }
  if (process.env.REMINDERS_ENABLED === 'true' && policy.reminders) {
    const queueClient = new Client().setEndpoint(config.endpoint).setProject(config.project).setKey(key);
    try {
      await createReminderDispatcher({db: new TablesDB(queueClient), functions: new Functions(queueClient)}).dispatch(accountId);
    } catch {
      console.warn('Reminder delivery remains queued for repair.');
    }
  }
}

async function enforceLoginBudget(db, database, email) {
  const now = Date.now();
  const hour = Math.floor(now / 3600000);
  const rowId = createHash('sha256').update(`${hour}:${email.trim().toLowerCase()}`).digest('hex').slice(0, 32);
  const args = {databaseId: database, tableId: 'login_limits', rowId};
  let row;
  try {
    row = await db.createRow({
      ...args,
      data: {attempts: 1, expiresAt: new Date((hour + 2) * 3600000).toISOString()},
      permissions: [],
    });
  } catch (error) {
    if (error.code !== 409) throw error;
    row = await db.incrementRowColumn({...args, column: 'attempts', value: 1});
  }
  if (row.attempts > 20) throw Object.assign(Error('Too many sign-in attempts. Try again later.'), {code: 429});
  // Bound retention without a process-local timer. Never retain email addresses in this table.
  const expired = await db.listRows({
    databaseId: database,
    tableId: 'login_limits',
    queries: [Query.lessThan('expiresAt', new Date(now).toISOString()), Query.limit(25)],
  });
  for (const item of expired.rows) {
    try {
      await db.deleteRow({...args, rowId: item.$id});
    } catch (error) {
      if (error.code !== 404) throw error;
    }
  }
}

export function createAppwriteContext(config, key, userAgent = '') {
  const requestScope = new AsyncLocalStorage();
  const client = () =>
    new AccountOperationClient()
      .setEndpoint(config.endpoint)
      .setProject(config.project)
      .setForwardedUserAgent(userAgent);
  const anonymous = () => new Account(client());
  const elevated = () => {
    if (!key) throw Object.assign(Error('Cloud credentials unavailable.'), {code: 503});
    return client().setKey(key);
  };
  const session = secret => {
    if (!secret) throw Object.assign(Error('Sign in.'), {code: 401});
    return client().setSession(secret);
  };
  const profileArgs = id => ({databaseId: config.database, tableId: config.profileTable, rowId: id});
  const profileData = row => ({timeZone: row.timeZone, units: row.units});

  async function resolveAccount(secret) {
    const store = requestScope.getStore();
    if (store?.accounts.has(secret)) return store.accounts.get(secret);
    const account = await new Account(session(secret)).get();
    store?.accounts.set(secret, account);
    return account;
  }

  async function data(secret) {
    const sessionClient = session(secret);
    const account = await resolveAccount(secret);
    return {
      owner: account.$id,
      repository: createDataRepository(new TablesDB(sessionClient), account.$id),
      storage: new Storage(sessionClient),
    };
  }

  const catalogReader = repository => async id => {
    try {
      return (await repository.food(id)).food;
    } catch (error) {
      if (error.code === 404) return null;
      throw error;
    }
  };

  async function runBootstrap(owner, label, work) {
    if (hasActiveAccountOperation()) return work();
    return lifecycle().run(owner, label, operation => withinAccountOperation(operation, work));
  }

  async function checkLifecycle(owner) {
    const store = requestScope.getStore();
    if (store?.lifecycles?.has(owner)) return store.lifecycles.get(owner);
    const gate = await lifecycle().check(owner);
    store?.lifecycles?.set(owner, gate);
    return gate;
  }

  async function readStateEnsured(owner, repository) {
    try {
      return await repository.readState();
    } catch (error) {
      if (error?.code !== 404) throw error;
      await runBootstrap(owner, 'workspace.bootstrap', () =>
        createWorkspaceStore(new TablesDB(elevated()), owner).create(),
      );
      return repository.readState();
    }
  }

  async function readPartialStateEnsured(owner, repository, spec) {
    try {
      return await repository.readPartialState(spec);
    } catch (error) {
      if (error?.code !== 404) throw error;
      await runBootstrap(owner, 'workspace.bootstrap', () =>
        createWorkspaceStore(new TablesDB(elevated()), owner).create(),
      );
      return repository.readPartialState(spec);
    }
  }

  async function readView(secret, project) {
    const {owner, repository} = await data(secret);
    const state = await readStateEnsured(owner, repository);
    try {
      return await project(state);
    } catch (error) {
      mapViewError(error);
    }
  }

  async function readPartialView(secret, spec, project) {
    const {owner, repository} = await data(secret);
    const partial = await readPartialStateEnsured(owner, repository, spec);
    try {
      const value = await project(partial.state, partial.revision);
      return isPlainObject(value) && Object.hasOwn(value, 'revision')
        ? {...value, revision: partial.revision}
        : value;
    } catch (error) {
      mapViewError(error);
    }
  }

  async function ensureProfile(secret, account) {
    const store = requestScope.getStore();
    const cacheKey = `${secret}:${account.$id}`;
    if (store?.profiles.has(cacheKey)) return store.profiles.get(cacheKey);
    const db = new TablesDB(session(secret));
    const args = profileArgs(account.$id);
    let profile;
    try {
      profile = profileData(await db.getRow(args));
    } catch (error) {
      if (error.code !== 404) throw error;
      try {
        await runBootstrap(account.$id, 'profile.bootstrap', () =>
          new TablesDB(elevated()).createRow({
            ...args,
            data: {timeZone: 'UTC', units: 'metric'},
            permissions: [Permission.read(Role.user(account.$id))],
          }),
        );
      } catch (createError) {
        if (createError.code !== 409) throw createError;
      }
      profile = profileData(await db.getRow(args));
    }
    store?.profiles.set(cacheKey, profile);
    return profile;
  }

  async function calendarContext(secret, owner) {
    const profile = await ensureProfile(secret, {$id: owner});
    return captureCalendar(new Date(), profile.timeZone);
  }

  const budget = email => enforceLoginBudget(new TablesDB(elevated()), config.database, email);
  const login = async ({email, password}) => {
    await budget(email);
    return new Account(elevated()).createEmailPasswordSession({email, password, duration: 2592000});
  };

  async function insights(secret, input, project) {
    const {owner, repository, storage} = await data(secret);
    const [state, head] = await Promise.all([
      readStateEnsured(owner, repository),
      new TablesDB(session(secret)).getRow({databaseId: config.database, tableId: 'catalog_heads', rowId: 'active'}),
    ]);
    const catalog = await loadCatalogIndex({storage, head, namespace: config.endpoint + '/' + config.project});
    try {
      return await project(state, catalog, input);
    } catch (error) {
      mapViewError(error);
    }
  }

  const csvImports = async secret =>
    createCsvImportStore({db: new TablesDB(elevated()), ownerId: (await data(secret)).owner, reviewSecret: process.env.PHOTO_REVIEW_SECRET});

  const vapidConfig = () => ({publicKey: process.env.WEB_PUSH_PUBLIC_KEY, privateKey: process.env.WEB_PUSH_PRIVATE_KEY});
  const pushStore = async secret => {
    const {owner} = await data(secret);
    return createWebPushStore({db: new TablesDB(elevated()), ownerId: owner, origin: config.origin, vapid: vapidConfig()});
  };
  const reminderStore = async (secret, {ensureWorkspace = true} = {}) => {
    const {owner} = await data(secret);
    if (ensureWorkspace) await createWorkspaceStore(new TablesDB(elevated()), owner).create();
    return createReminderScheduleStore({db: new TablesDB(elevated()), ownerId: owner, origin: config.origin, vapid: vapidConfig()});
  };
  const backups = async secret => {
    const {owner} = await data(secret);
    const server = elevated();
    return createBackupStore({db: new TablesDB(server), storage: new Storage(server), ownerId: owner});
  };

  async function sweepOwnerMedia(owner) {
    const server = elevated();
    const db = new TablesDB(server);
    const storage = new Storage(server);
    const repository = createDataRepository(db, owner);
    return reclaimActiveWorkspaceMedia({
      db,
      storage,
      owner,
      database: config.database,
      loadState: async () => {
        const state = await repository.readState();
        return {
          state,
          activeReferences: new Set(backupReferences(state).map(ref => `${ref.namespace}:${ref.id}`)),
        };
      },
    });
  }

  const lifecycle = () => createAccountLifecycle({db: new TablesDB(elevated()), database: config.database});
  const deletion = () =>
    createAccountDeletion({
      db: new TablesDB(elevated()),
      storage: new Storage(elevated()),
      users: new Users(elevated()),
      lifecycle: lifecycle(),
      database: config.database,
    });

  return {
    config,
    key,
    requestScope,
    anonymous,
    elevated,
    session,
    resolveAccount,
    data,
    catalogReader,
    readStateEnsured,
    readPartialStateEnsured,
    readView,
    readPartialView,
    ensureProfile,
    calendarContext,
    profileArgs,
    profileData,
    budget,
    login,
    insights,
    csvImports,
    pushStore,
    reminderStore,
    backups,
    lifecycle,
    checkLifecycle,
    runBootstrap,
    sweepOwnerMedia,
    deletion,
  };
}
