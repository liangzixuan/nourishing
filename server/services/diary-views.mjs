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
import {mutatesReminders, mapViewError} from '../appwrite-context.mjs';

export function buildDiaryAndViewMethods(ctx) {
  const {data, readView, readStateEnsured, calendarContext, resolveAccount, ensureProfile, elevated, catalogReader, pushStore, reminderStore, csvImports, backups} = ctx;
  return {
    nutrientDetail: (secret, input) => readView(secret, state => nutrientDetail(state, input)),
    reportNutrientDetail: async (secret, input) => {
      const {owner} = await data(secret);
      const calendar = await calendarContext(secret, owner);
      return readView(secret, state => reportNutrientDetail(state, input, {now: new Date(calendar.asOf), timeZone: calendar.timeZone}));
    },
    diaryCalendar: async (secret, input) => {
      const {owner} = await data(secret);
      const calendar = await calendarContext(secret, owner);
      return readView(secret, state => diaryCalendarView(state, input, calendar));
    },
    diaryToolsReview: (secret, input) => readView(secret, state => diaryToolsReview(state, input)),
    printReportOptions: async secret => {
      const {owner} = await data(secret);
      return readView(secret, state => ({...printReportOptions(state), accountId: owner}));
    },
    previewPrintReport: async (secret, input) => {
      const {owner} = await data(secret);
      const calendar = await calendarContext(secret, owner);
      return readView(secret, state => ({
        ...previewPrintReport(state, input, {now: new Date(calendar.asOf), timeZone: calendar.timeZone}),
        accountId: owner,
      }));
    },
    glucoseTimeline: async (secret, input) => {
      const {owner} = await data(secret);
      const calendar = await calendarContext(secret, owner);
      return readView(secret, state => glucoseView(state, input, {now: new Date(calendar.asOf), timeZone: calendar.timeZone}));
    },
    cycleView: async (secret, input) => {
      const {owner} = await data(secret);
      const calendar = await calendarContext(secret, owner);
      return readView(secret, state => cycleView(state, input, {now: new Date(calendar.asOf), timeZone: calendar.timeZone}));
    },
    cycleImportPreview: (secret, input) => readView(secret, state => previewCycleImport(state, input)),
    cycleRemovalPreview: (secret, input) => readView(secret, state => previewCycleRemoval(state, input)),
    coachPreferences: secret => readView(secret, coachView),
    coachAnswer: (secret, input) => readView(secret, state => coachAnswer(state, input)),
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
    dashboard: async (secret, date) => {
      const {owner, repository} = await data(secret);
      const [state, context] = await Promise.all([readStateEnsured(owner, repository), calendarContext(secret, owner)]);
      return dashboardView(state, {date}, context);
    },
    offlineSnapshot: async secret => {
      const {owner} = await data(secret);
      const store = createWorkspaceStore(new TablesDB(elevated()), owner);
      await store.create();
      return store.offlineSnapshot();
    },
    offlineCommand: mutatesReminders(async (secret, input) => {
      const {owner} = await data(secret);
      const calendar = await calendarContext(secret, owner);
      return createWorkspaceStore(new TablesDB(elevated()), owner).offlineCommand(input, calendar);
    }),
    pushConnection: async secret => (await pushStore(secret)).status(),
    reminders: async secret => ({...(await (await pushStore(secret)).status()), ...(await (await reminderStore(secret)).status())}),
    saveReminder: mutatesReminders(async (secret, input) => (await reminderStore(secret)).save(input)),
    deleteReminder: mutatesReminders(async (secret, input) => (await reminderStore(secret)).remove(input)),
    reminderSettings: mutatesReminders(async (secret, input) => (await reminderStore(secret)).settings(input)),
    subscribePush: mutatesReminders(async (secret, input) => (await pushStore(secret)).subscribe(input)),
    unsubscribePush: mutatesReminders(async (secret, input) => (await pushStore(secret)).unsubscribe(input)),
    testPush: mutatesReminders(async (secret, input) => (await pushStore(secret)).test(input)),
    previewCsvImport: async (secret, input) => (await csvImports(secret)).preview(input),
    importCsv: mutatesReminders(async (secret, input) => (await csvImports(secret)).import(input), {scheduler: true}),
    exportBackup: async secret => (await backups(secret)).export(),
    listRecoveries: async secret => (await backups(secret)).listRecoveries(),
    inspectRecovery: async (secret, input) => (await backups(secret)).inspectRecovery(input),
    inspectBackup: async (secret, input) => (await backups(secret)).inspect(input),
    uploadBackupMedia: async (secret, input) => (await backups(secret)).upload(input),
    restoreBackup: mutatesReminders(async (secret, input) => (await backups(secret)).restore(input), {scheduler: true}),
    profileSettings: (secret, date) => readView(secret, state => profileSettingsView(state, date)),
    fasting: async (secret, input) => {
      const {owner, repository} = await data(secret);
      const [state, context] = await Promise.all([readStateEnsured(owner, repository), calendarContext(secret, owner)]);
      return fastingView(state, context, input);
    },
    previewTargetPolicy: async (secret, input) => {
      const {owner, repository} = await data(secret);
      const [state, context] = await Promise.all([readStateEnsured(owner, repository), calendarContext(secret, owner)]);
      try {
        return previewTargetPolicy(state, input, context);
      } catch (error) {
        mapViewError(error);
      }
    },
    targetTemplatePreview: (secret, input) => readView(secret, state => previewMacroTemplate(state, input)),
    targetPolicies: async (secret, date) => {
      const {owner, repository} = await data(secret);
      const [state, context] = await Promise.all([readStateEnsured(owner, repository), calendarContext(secret, owner)]);
      return targetPolicyView(state, date, context);
    },
    repeats: (secret, date) => readView(secret, state => repeatView(state, date)),
    exerciseCatalog: async secret => {
      await data(secret);
      return exerciseCatalogView();
    },
    pauseLife: secret => readView(secret, pauseLifeView),
    display: secret => readView(secret, state => displayView(state)),
    recordOptions: (secret, date) => readView(secret, state => recordOptions(state, date)),
    recordItem: (secret, input) => readView(secret, state => recordView(state, input)),
    exercises: async (secret, input) => {
      await data(secret);
      return exerciseSearch(input);
    },
    exerciseEstimate: (secret, input) => readView(secret, state => exerciseEstimateView(state, input)),
    charts: async (secret, input) => {
      const {owner, repository} = await data(secret);
      const [state, calendar] = await Promise.all([readStateEnsured(owner, repository), calendarContext(secret, owner)]);
      try {
        return chartSurfaceView(state, input, {now: new Date(calendar.asOf), timeZone: calendar.timeZone});
      } catch (error) {
        mapViewError(error);
      }
    },
    exportReport: (secret, input) => readView(secret, state => csvReport(state, input)),
    nutrientTargets: (secret, date) => readView(secret, state => nutrientTargetsView(state, date)),
    targets: async (secret, date) => {
      const {owner, repository} = await data(secret);
      return targetView(await readStateEnsured(owner, repository), date);
    },
    nutritionReport: async (secret, options) => {
      const {owner, repository} = await data(secret);
      const [state, profile] = await Promise.all([
        readStateEnsured(owner, repository),
        ensureProfile(secret, {$id: owner}),
      ]);
      return reportView(state, options, {timeZone: profile.timeZone});
    },
    readDiary: async (secret, date) => {
      const {owner, repository} = await data(secret);
      const [state, calendar] = await Promise.all([readStateEnsured(owner, repository), calendarContext(secret, owner)]);
      return repository.diaryFromState(state, date, {now: new Date(calendar.asOf), timeZone: calendar.timeZone});
    },
    workspaceCommand: mutatesReminders(async (secret, input) => {
      const {owner, repository} = await data(secret);
      return createWorkspaceStore(new TablesDB(elevated()), owner).command(
        input,
        catalogReader(repository),
        await calendarContext(secret, owner),
      );
    }, {scheduler: input => /^(?:fast|fasting)\./.test(input[0]?.type ?? '')}),
    entryAdjustment: (secret, input) => readView(secret, state => entryAdjustmentView(state, input)),
    previewEntryAdjustment: async (secret, payload) => {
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
    },
    previewDiary: async (secret, payload) => {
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
    },
  };
}
