import {TablesDB} from 'node-appwrite';
import {pauseLifeView} from '../pause-life-settings.mjs';
import {diaryCalendarView} from '../diary-calendar-view.mjs';
import {displayView} from '../display-settings.mjs';
import {glucoseView, cycleView, previewCycleImport, previewCycleRemoval} from '../health-controls.mjs';
import {nutrientDetail, reportNutrientDetail} from '../nutrient-detail.mjs';
import {diaryToolsReview, diaryEnergy} from '../diary-tools.mjs';
import {printReportOptions, previewPrintReport} from '../print-report.mjs';
import {takeCoachPromptBudget} from '../provider-budget.mjs';
import {entryAdjustmentView, previewEntryAdjustment} from '../entry-adjustments.mjs';
import {coachView, coachAnswer} from '../coach-view.mjs';
import {createCloudCoach} from '../cloud-coach.mjs';
import {dashboardView} from '../dashboard-view.mjs';
import {profileSettingsView} from '../profile-settings.mjs';
import {fastingView} from '../fasting.mjs';
import {createWorkspaceStore} from '../workspace-store.mjs';
import {previewDiaryItem, captureCatalogFood} from '../domain/workspace.mjs';
import {validateAction, readActionFoods, captureActionFoods} from '../workspace-commands.mjs';
import {nutrientTargetsView, targetView, reportView} from '../nutrition-views.mjs';
import {csvReport} from '../chart-view.mjs';
import {chartSurfaceView} from '../dashboard-pinned-charts.mjs';
import {repeatView} from '../repeat-view.mjs';
import {recordOptions, recordView, exerciseSearch, exerciseEstimateView, exerciseCatalogView} from '../record-views.mjs';
import {targetPolicyView, previewTargetPolicy, previewMacroTemplate} from '../target-policy-view.mjs';
import {DIARY_BASE_FAMILIES} from '../data-repository.mjs';
import {readOnly, mutatesReminders, mapViewError} from '../appwrite-context.mjs';

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const SETTINGS_ONLY_SPEC = Object.freeze({families: ['version', 'profile', 'settings']});
const TARGET_BASE_FAMILIES = Object.freeze(['version', 'profile', 'settings', 'foods', 'recipes', 'meals', 'biometrics']);
const targetSpecForDate = date =>
  ISO_DAY.test(date ?? '')
    ? {families: [...TARGET_BASE_FAMILIES], dated: {families: ['entries', 'notes'], days: [date]}}
    : {families: [...TARGET_BASE_FAMILIES]};

const MEDIA_RELEASING_COMMANDS = new Set([
  'snapshot.delete',
  'note.delete',
  'note.photo.save',
  'entry.delete',
  'entries.delete',
  'day.clear',
  'diary.clear',
  'group.clear',
]);

export function buildDiaryAndViewMethods(ctx) {
  const {data, readView, readPartialView, readStateEnsured, readPartialStateEnsured, calendarContext, resolveAccount, ensureProfile, elevated, catalogReader, pushStore, reminderStore, csvImports, backups, runBootstrap, sweepOwnerMedia} = ctx;
  return {
    nutrientDetail: readOnly((secret, input) =>
      ISO_DAY.test(input?.date ?? '')
        ? readPartialView(
            secret,
            {
              families: ['version', 'profile', 'settings', 'foods', 'recipes', 'meals'],
              dated: {families: ['entries', 'notes', 'biometrics'], days: [input.date]},
            },
            state => nutrientDetail(state, input),
          )
        : readView(secret, state => nutrientDetail(state, input)),
    ),
    reportNutrientDetail: readOnly(async (secret, input) => {
      const {owner} = await data(secret);
      const calendar = await calendarContext(secret, owner);
      return readView(secret, state => reportNutrientDetail(state, input, {now: new Date(calendar.asOf), timeZone: calendar.timeZone}));
    }),
    diaryCalendar: readOnly(async (secret, input) => {
      const {owner} = await data(secret);
      const calendar = await calendarContext(secret, owner);
      return readView(secret, state => diaryCalendarView(state, input, calendar));
    }),
    diaryToolsReview: readOnly((secret, input) => readView(secret, state => diaryToolsReview(state, input))),
    printReportOptions: readOnly(async secret => {
      const {owner} = await data(secret);
      return readPartialView(
        secret,
        {families: ['version', 'profile', 'settings', 'charts']},
        state => ({...printReportOptions(state), accountId: owner}),
      );
    }),
    previewPrintReport: readOnly(async (secret, input) => {
      const {owner} = await data(secret);
      const calendar = await calendarContext(secret, owner);
      return readView(secret, state => ({
        ...previewPrintReport(state, input, {now: new Date(calendar.asOf), timeZone: calendar.timeZone}),
        accountId: owner,
      }));
    }),
    glucoseTimeline: readOnly(async (secret, input) => {
      const {owner} = await data(secret);
      const calendar = await calendarContext(secret, owner);
      return readView(secret, state => glucoseView(state, input, {now: new Date(calendar.asOf), timeZone: calendar.timeZone}));
    }),
    cycleView: readOnly(async (secret, input) => {
      const {owner} = await data(secret);
      const calendar = await calendarContext(secret, owner);
      return readView(secret, state => cycleView(state, input, {now: new Date(calendar.asOf), timeZone: calendar.timeZone}));
    }),
    cycleImportPreview: readOnly((secret, input) => readView(secret, state => previewCycleImport(state, input))),
    cycleRemovalPreview: readOnly((secret, input) => readView(secret, state => previewCycleRemoval(state, input))),
    coachPreferences: readOnly(secret => readPartialView(secret, SETTINGS_ONLY_SPEC, coachView)),
    coachAnswer: readOnly((secret, input) => readView(secret, state => coachAnswer(state, input))),
    coachPrompt: async (secret, input, signal) => {
      const {owner, repository} = await data(secret);
      await takeCoachPromptBudget(new TablesDB(elevated()), {database: ctx.config.database, owner});
      const [account, state, calendar] = await Promise.all([
        resolveAccount(secret),
        readStateEnsured(owner, repository),
        calendarContext(secret, owner),
      ]);
      return createCloudCoach().respond(state, input, {
        firstName: account?.name ?? '',
        now: new Date(calendar.asOf),
        timeZone: calendar.timeZone,
        signal,
      });
    },
    dashboard: readOnly(async (secret, date) => {
      const {owner, repository} = await data(secret);
      const [state, context] = await Promise.all([readStateEnsured(owner, repository), calendarContext(secret, owner)]);
      return dashboardView(state, {date}, context);
    }),
    offlineSnapshot: readOnly(async secret => {
      const {owner} = await data(secret);
      const store = createWorkspaceStore(new TablesDB(elevated()), owner);
      try {
        return await store.offlineSnapshot();
      } catch (error) {
        if (error?.code !== 404) throw error;
        await runBootstrap(owner, 'offlineSnapshot.bootstrap', () => store.create());
        return store.offlineSnapshot();
      }
    }),
    offlineCommand: mutatesReminders(async (secret, input) => {
      const {owner} = await data(secret);
      const calendar = await calendarContext(secret, owner);
      return createWorkspaceStore(new TablesDB(elevated()), owner).offlineCommand(input, calendar);
    }),
    pushConnection: readOnly(async secret => (await pushStore(secret)).status()),
    reminders: readOnly(async secret => ({
      ...(await (await pushStore(secret)).status()),
      ...(await (await reminderStore(secret, {ensureWorkspace: false})).status()),
    })),
    saveReminder: mutatesReminders(async (secret, input) => (await reminderStore(secret)).save(input)),
    deleteReminder: mutatesReminders(async (secret, input) => (await reminderStore(secret)).remove(input)),
    reminderSettings: mutatesReminders(async (secret, input) => (await reminderStore(secret)).settings(input)),
    subscribePush: mutatesReminders(async (secret, input) => (await pushStore(secret)).subscribe(input)),
    unsubscribePush: mutatesReminders(async (secret, input) => (await pushStore(secret)).unsubscribe(input)),
    testPush: mutatesReminders(async (secret, input) => (await pushStore(secret)).test(input)),
    previewCsvImport: async (secret, input) => (await csvImports(secret)).preview(input),
    importCsv: mutatesReminders(async (secret, input) => (await csvImports(secret)).import(input), {scheduler: true}),
    exportBackup: readOnly(async secret => (await backups(secret)).export()),
    listRecoveries: readOnly(async secret => (await backups(secret)).listRecoveries()),
    inspectRecovery: async (secret, input) => (await backups(secret)).inspectRecovery(input),
    inspectBackup: async (secret, input) => (await backups(secret)).inspect(input),
    uploadBackupMedia: async (secret, input) => (await backups(secret)).upload(input),
    restoreBackup: mutatesReminders(async (secret, input) => (await backups(secret)).restore(input), {scheduler: true}),
    profileSettings: readOnly((secret, date) =>
      ISO_DAY.test(date ?? '')
        ? readPartialView(secret, targetSpecForDate(date), state => profileSettingsView(state, date))
        : readView(secret, state => profileSettingsView(state, date)),
    ),
    fasting: readOnly(async (secret, input) => {
      const {owner, repository} = await data(secret);
      const [partial, context] = await Promise.all([
        readPartialStateEnsured(owner, repository, {families: ['version', 'profile', 'settings', 'fasts', 'fastingPlan']}),
        calendarContext(secret, owner),
      ]);
      return fastingView(partial.state, context, input, partial.revision);
    }),
    previewTargetPolicy: readOnly(async (secret, input) => {
      const {owner, repository} = await data(secret);
      const [partial, context] = await Promise.all([
        readPartialStateEnsured(owner, repository, targetSpecForDate(input?.date)),
        calendarContext(secret, owner),
      ]);
      try {
        return {...previewTargetPolicy(partial.state, input, context), revision: partial.revision};
      } catch (error) {
        mapViewError(error);
      }
    }),
    targetTemplatePreview: readOnly((secret, input) =>
      ISO_DAY.test(input?.date ?? '')
        ? readPartialView(secret, targetSpecForDate(input.date), state => previewMacroTemplate(state, input))
        : readView(secret, state => previewMacroTemplate(state, input)),
    ),
    targetPolicies: readOnly(async (secret, date) => {
      const {owner, repository} = await data(secret);
      const [partial, context] = await Promise.all([
        readPartialStateEnsured(owner, repository, targetSpecForDate(date)),
        calendarContext(secret, owner),
      ]);
      return {...targetPolicyView(partial.state, date, context), revision: partial.revision};
    }),
    repeats: readOnly((secret, date) =>
      ISO_DAY.test(date ?? '')
        ? readPartialView(
            secret,
            {
              families: ['version', 'settings', 'foods', 'recipes', 'meals', 'repeats'],
              dated: {families: ['entries'], days: [date]},
            },
            state => repeatView(state, date),
          )
        : readView(secret, state => repeatView(state, date)),
    ),
    exerciseCatalog: readOnly(async secret => {
      await data(secret);
      return exerciseCatalogView();
    }),
    pauseLife: readOnly(secret => readPartialView(secret, SETTINGS_ONLY_SPEC, pauseLifeView)),
    display: readOnly(secret => readPartialView(secret, SETTINGS_ONLY_SPEC, state => displayView(state))),
    recordOptions: readOnly((secret, date) =>
      ISO_DAY.test(date ?? '')
        ? readPartialView(secret, targetSpecForDate(date), state => recordOptions(state, date))
        : readView(secret, state => recordOptions(state, date)),
    ),
    recordItem: readOnly((secret, input) =>
      ISO_DAY.test(input?.date ?? '')
        ? readPartialView(
            secret,
            {
              families: ['version', 'profile', 'settings', 'foods', 'recipes', 'meals'],
              dated: {families: ['entries', 'notes', 'biometrics'], days: [input.date]},
            },
            state => recordView(state, input),
          )
        : readView(secret, state => recordView(state, input)),
    ),
    exercises: readOnly(async (secret, input) => {
      await data(secret);
      return exerciseSearch(input);
    }),
    exerciseEstimate: readOnly((secret, input) =>
      ISO_DAY.test(input?.date ?? '')
        ? readPartialView(secret, targetSpecForDate(input.date), state => exerciseEstimateView(state, input))
        : readView(secret, state => exerciseEstimateView(state, input)),
    ),
    charts: readOnly(async (secret, input) => {
      const {owner, repository} = await data(secret);
      const [state, calendar] = await Promise.all([readStateEnsured(owner, repository), calendarContext(secret, owner)]);
      try {
        return chartSurfaceView(state, input, {now: new Date(calendar.asOf), timeZone: calendar.timeZone});
      } catch (error) {
        mapViewError(error);
      }
    }),
    exportReport: readOnly((secret, input) => readView(secret, state => csvReport(state, input))),
    nutrientTargets: readOnly((secret, date) =>
      ISO_DAY.test(date ?? '')
        ? readPartialView(secret, targetSpecForDate(date), state => nutrientTargetsView(state, date))
        : readView(secret, state => nutrientTargetsView(state, date)),
    ),
    targets: readOnly(async (secret, date) => {
      if (!ISO_DAY.test(date ?? '')) {
        const {owner, repository} = await data(secret);
        return targetView(await readStateEnsured(owner, repository), date);
      }
      return readPartialView(secret, targetSpecForDate(date), state => targetView(state, date));
    }),
    nutritionReport: readOnly(async (secret, options) => {
      const {owner, repository} = await data(secret);
      const [state, profile] = await Promise.all([
        readStateEnsured(owner, repository),
        ensureProfile(secret, {$id: owner}),
      ]);
      return reportView(state, options, {timeZone: profile.timeZone});
    }),
    readDiary: readOnly(async (secret, date) => {
      const {owner, repository} = await data(secret);
      if (!ISO_DAY.test(date ?? '')) {
        const [state, calendar] = await Promise.all([readStateEnsured(owner, repository), calendarContext(secret, owner)]);
        return repository.diaryFromState(state, date, {now: new Date(calendar.asOf), timeZone: calendar.timeZone});
      }
      const [partial, calendar] = await Promise.all([
        readPartialStateEnsured(owner, repository, {
          families: [...DIARY_BASE_FAMILIES],
          dated: {families: ['entries', 'notes'], days: [date]},
        }),
        calendarContext(secret, owner),
      ]);
      return repository.diaryFromState(
        partial.state,
        date,
        {now: new Date(calendar.asOf), timeZone: calendar.timeZone},
        partial.revision,
      );
    }),
    workspaceCommand: mutatesReminders(async (secret, input) => {
      const {owner, repository} = await data(secret);
      const result = await createWorkspaceStore(new TablesDB(elevated()), owner).command(
        input,
        catalogReader(repository),
        await calendarContext(secret, owner),
      );
      if (MEDIA_RELEASING_COMMANDS.has(input?.type)) void sweepOwnerMedia(owner).catch(() => {});
      return result;
    }, {scheduler: input => /^(?:fast|fasting)\./.test(input[0]?.type ?? '')}),
    entryAdjustment: readOnly((secret, input) => readView(secret, state => entryAdjustmentView(state, input))),
    previewEntryAdjustment: readOnly(async (secret, payload) => {
      const action = {type: 'entry.ingredients.adjust', payload};
      validateAction(action);
      const {repository} = await data(secret);
      const state = await repository.readState();
      const prepared = captureActionFoods(state, action, await readActionFoods(action, catalogReader(repository)));
      try {
        return previewEntryAdjustment(state, prepared.payload);
      } catch (error) {
        mapViewError(error);
      }
    }),
    previewDiary: readOnly(async (secret, payload) => {
      const {repository} = await data(secret);
      const state = await repository.readState();
      validateAction({type: payload?.id ? 'entry.update' : 'entry.add', payload});
      const p = {...payload};
      try {
        if (p.foodId && !state.foods.some(row => row.id === p.foodId)) {
          p.foodId = captureCatalogFood(state, (await repository.food(p.foodId)).food).id;
        }
        const preview = previewDiaryItem(state, p);
        return {...preview, energy: diaryEnergy(state, preview.nutrition.totals.calories)};
      } catch (error) {
        mapViewError(error, [400, 409]);
      }
    }),
  };
}
