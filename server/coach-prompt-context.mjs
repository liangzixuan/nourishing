import Big from 'big.js';
import {date as calendarDate} from './domain/calendar.mjs';
import {calculateSummary,entryFacts} from './domain/nutrition.mjs';
import {createNutritionReportCapture} from './domain/nutrition-report.mjs';
import {coachPreferencesView} from './domain/coach-preferences.mjs';
import {parseEnergyUnit,convertEnergy} from './domain/energy-units.mjs';
import {carbohydratePreferences} from './domain/carbohydrate-policy.mjs';
import {parseEnergyPolicy} from './domain/energy-policy.mjs';
import {weightSeries} from './domain/body-chart-sources.mjs';
import {createWeightGoalView} from './domain/weight-goal-view.mjs';
import {weightKilogramsPerUnit} from './domain/weight-units.mjs';
import {createLoggingStreakView} from './domain/logging-streaks.mjs';
import {coachMessages} from './domain/public/locales/coach.js';

export const COACH_PROMPTS = Object.freeze([
  'daily_summary',
  'encouragement',
  'logging_habits',
  'goals_settings',
  'recommend_meal',
]);

const round = (value, digits = 1) =>
  Number.isFinite(value) ? Number(value.toFixed(digits)) : null;

const shiftDate = (day, delta) =>
  new Date(Date.parse(day + 'T12:00:00Z') + delta * 86400000).toISOString().slice(0, 10);

function resolveTimeOfDay(now, timeZone, localHour) {
  let hour = Number.isInteger(localHour) && localHour >= 0 && localHour <= 23 ? localHour : null;
  if (hour === null) {
    try {
      const part = new Intl.DateTimeFormat('en-US', {
        timeZone: timeZone || 'UTC',
        hour: '2-digit',
        hourCycle: 'h23',
      })
        .formatToParts(now)
        .find(p => p.type === 'hour');
      hour = part ? Number(part.value) : now.getUTCHours();
    } catch {
      hour = now.getUTCHours();
    }
  }
  if (hour >= 5 && hour < 11) return 'morning';
  if (hour >= 11 && hour < 15) return 'midday';
  if (hour >= 15 && hour < 21) return 'evening';
  return 'night';
}

function macroSnapshot(totals, targets, carbKey, energyUnit) {
  const energy = value =>
    Number.isFinite(value) ? round(convertEnergy(value, 'kcal', energyUnit), 0) : null;
  const pick = (obj, key) => (Number.isFinite(obj?.[key]) ? round(obj[key], 1) : null);
  const rem = (cons, tgt) =>
    Number.isFinite(cons) && Number.isFinite(tgt) ? round(tgt - cons, 1) : null;
  const calConsumed = energy(totals?.calories);
  const calTarget = energy(targets?.calories);
  return {
    energyUnit,
    consumed: {
      energy: calConsumed,
      proteinG: pick(totals, 'protein'),
      carbsG: pick(totals, carbKey),
      fatG: pick(totals, 'fat'),
      fiberG: pick(totals, 'fiber'),
    },
    targets: {
      energy: calTarget,
      proteinG: pick(targets, 'protein'),
      carbsG: pick(targets, carbKey),
      fatG: pick(targets, 'fat'),
      fiberG: pick(targets, 'fiber'),
    },
    remaining: {
      energy: calConsumed !== null && calTarget !== null ? round(calTarget - calConsumed, 0) : null,
      proteinG: rem(totals?.protein, targets?.protein),
      carbsG: rem(totals?.[carbKey], targets?.[carbKey]),
      fatG: rem(totals?.fat, targets?.fat),
    },
  };
}

/** Build a compact, factual coaching snapshot grounded in the user's real last 14 days of data. */
export function buildCoachPromptContext(
  state,
  {date, localHour} = {},
  {firstName = '', now = new Date(), timeZone = 'UTC'} = {},
) {
  const day = calendarDate(date);
  const from14 = shiftDate(day, -13);
  const energyUnit = parseEnergyUnit(state.settings?.energyUnit ?? 'kcal');
  const language = Object.hasOwn(coachMessages, state.settings?.appLanguage)
    ? state.settings.appLanguage
    : 'en';
  const carbPref = carbohydratePreferences(state.settings);
  const carbKey = carbPref.mode === 'net' ? 'netCarbohydrate' : 'carbs';

  const todaySummary = calculateSummary(state, day);
  const todayFoodEntries = (state.entries ?? []).filter(r => r.date === day && r.kind !== 'exercise');
  const todayExercises = (state.entries ?? []).filter(r => r.date === day && r.kind === 'exercise');
  const todayFoods = todayFoodEntries.slice(0, 20).map(row => {
    try {
      const facts = entryFacts(state, row);
      return {
        name: facts.name,
        group: row.group ?? null,
        energy: Number.isFinite(facts.nutrients?.calories)
          ? round(convertEnergy(facts.nutrients.calories, 'kcal', energyUnit), 0)
          : null,
        proteinG: round(facts.nutrients?.protein, 1),
        carbsG: round(facts.nutrients?.[carbKey], 1),
        fatG: round(facts.nutrients?.fat, 1),
      };
    } catch {
      return {name: row.name ?? 'Logged food', group: row.group ?? null};
    }
  });

  const todayMacros = macroSnapshot(
    todaySummary.totals,
    todaySummary.targets,
    carbKey,
    energyUnit,
  );
  const todayCaloriesTarget = Number.isFinite(todaySummary.energy?.target)
    ? round(convertEnergy(todaySummary.energy.target, 'kcal', energyUnit), 0)
    : todayMacros.targets.energy;
  const todayCaloriesConsumed = Number.isFinite(todaySummary.energy?.consumed)
    ? round(convertEnergy(todaySummary.energy.consumed, 'kcal', energyUnit), 0)
    : todayMacros.consumed.energy;
  const todayCaloriesRemaining = Number.isFinite(todaySummary.energy?.remaining)
    ? round(convertEnergy(todaySummary.energy.remaining, 'kcal', energyUnit), 0)
    : todayCaloriesTarget !== null && todayCaloriesConsumed !== null
      ? round(todayCaloriesTarget - todayCaloriesConsumed, 0)
      : null;

  todayMacros.consumed.energy = todayCaloriesConsumed;
  todayMacros.targets.energy = todayCaloriesTarget;
  todayMacros.remaining.energy = todayCaloriesRemaining;

  const {report} = createNutritionReportCapture(
    state,
    {from: from14, to: day, dayFilter: 'nonempty', includeToday: true, includeSupplements: true},
    {now, timeZone},
  );
  const daysWithFood = new Set(
    (state.entries ?? [])
      .filter(r => r.date >= from14 && r.date <= day && r.kind !== 'exercise')
      .map(r => r.date),
  ).size;
  const daysWithExercise = new Set(
    (state.entries ?? [])
      .filter(r => r.date >= from14 && r.date <= day && r.kind === 'exercise')
      .map(r => r.date),
  ).size;
  const daysWithBiometrics = new Set(
    (state.biometrics ?? []).filter(r => r.date >= from14 && r.date <= day).map(r => r.date),
  ).size;
  const daysWithWater = (state.biometrics ?? []).filter(
    r => r.date >= from14 && r.date <= day && (r.type === 'Water' || r.type === 'water'),
  );
  const uniqueWaterDays = new Set(daysWithWater.map(r => r.date)).size;
  const completedDays14 = (state.settings?.completedDays ?? []).filter(
    d => d >= from14 && d <= day,
  ).length;

  const reportById = new Map((report.nutrients ?? []).map(n => [n.id, n]));
  const avgEnergy = report.energy?.summary?.find(r => r.id === 'consumed')?.mean;
  const avgTarget = report.energy?.summary?.find(r => r.id === 'target')?.mean;
  const avgExpenditure = report.energy?.summary?.find(r => r.id === 'expenditure')?.mean;

  const microCandidates = (report.nutrients ?? [])
    .filter(
      n =>
        !['calories', 'protein', 'carbs', 'netCarbohydrate', 'fat'].includes(n.id) &&
        Number.isFinite(n.mean) &&
        Number.isFinite(n.percentOfMeanTarget),
    )
    .map(n => ({
      id: n.id,
      name: n.name,
      mean: round(n.mean, 1),
      unit: n.unit,
      percentOfTarget: round(n.percentOfMeanTarget, 0),
    }));
  const lowestMicros = [...microCandidates]
    .sort((a, b) => a.percentOfTarget - b.percentOfTarget)
    .slice(0, 5);
  const highestMicros = [...microCandidates]
    .sort((a, b) => b.percentOfTarget - a.percentOfTarget)
    .slice(0, 3);

  const weight = weightSeries(state, day);
  const profileUnit = state.profile?.units === 'imperial' ? 'lb' : 'kg';
  const weightUnit = weight.metric?.unit ?? profileUnit;
  const latestWeight = weight.records.at(-1) ?? null;
  const recentWeights = weight.records.filter(r => r.date >= from14 && r.date <= day);
  const weightChange14d =
    recentWeights.length >= 2
      ? round(recentWeights.at(-1).value - recentWeights[0].value, 2)
      : null;

  const planned = createWeightGoalView(state, day, {now, timeZone, context: 'dashboard'});
  const weightGoal = planned
    ? {
        mode: planned.weeklyChange === 0 ? 'maintain' : planned.weeklyChange < 0 ? 'lose' : 'gain',
        goalWeight: round(planned.goalWeight, 1),
        weeklyChange: round(planned.weeklyChange, 2),
        unit: planned.unit,
      }
    : Number.isFinite(state.profile?.weight)
      ? {
          mode:
            state.profile?.goal === 'Lose'
              ? 'lose'
              : state.profile?.goal === 'Gain'
                ? 'gain'
                : 'maintain',
          goalWeight: round(
            new Big(state.profile.weight).div(weightKilogramsPerUnit[profileUnit]).toNumber(),
            1,
          ),
          weeklyChange: null,
          unit: profileUnit,
        }
      : null;

  const energyPolicy = parseEnergyPolicy(state.settings?.energyPolicy);
  const streaks = createLoggingStreakView(state, {now, timeZone});
  const coachPrefs = coachPreferencesView(state).preferences;

  return {
    firstName: String(firstName ?? '').trim().split(/\s+/)[0] || '',
    date: day,
    timeOfDay: resolveTimeOfDay(now, timeZone, localHour),
    language,
    energyUnit,
    weightUnit,
    carbohydrateMode: carbPref.mode,
    coachSettings: {
      goals: coachPrefs.goals || null,
      dietaryConstraints: coachPrefs.dietaryPreferences || null,
      notes: coachPrefs.notes || null,
    },
    today: {
      loggedFoodCount: todayFoodEntries.length,
      loggedExerciseCount: todayExercises.length,
      exerciseEnergy: todayExercises.length
        ? round(
            convertEnergy(
              todayExercises.reduce((s, e) => s + (Number(e.caloriesBurned) || 0), 0),
              'kcal',
              energyUnit,
            ),
            0,
          )
        : 0,
      waterMl: round(todaySummary.hydration?.logged, 0),
      waterTargetMl: round(todaySummary.hydration?.target, 0),
      completed: Boolean(state.settings?.completedDays?.includes(day)),
      foods: todayFoods,
      ...todayMacros,
    },
    last14Days: {
      from: from14,
      to: day,
      daysWithFood,
      daysWithExercise,
      daysWithBiometrics,
      daysWithWater: uniqueWaterDays,
      completedDays: completedDays14,
      averagesOverLoggedDays: {
        energy: Number.isFinite(avgEnergy) ? round(convertEnergy(avgEnergy, 'kcal', energyUnit), 0) : null,
        targetEnergy: Number.isFinite(avgTarget) ? round(convertEnergy(avgTarget, 'kcal', energyUnit), 0) : null,
        expenditureEnergy: Number.isFinite(avgExpenditure)
          ? round(convertEnergy(avgExpenditure, 'kcal', energyUnit), 0)
          : null,
        proteinG: round(reportById.get('protein')?.mean, 1),
        carbsG: round(
          carbPref.mode === 'net'
            ? report.carbohydrates?.net?.summary?.mean
            : reportById.get('carbs')?.mean,
          1,
        ),
        fatG: round(reportById.get('fat')?.mean, 1),
        fiberG: round(reportById.get('fiber')?.mean, 1),
      },
      lowestMicronutrients: lowestMicros,
      highestMicronutrients: highestMicros,
    },
    weightAndGoals: {
      latestWeight: latestWeight
        ? {value: round(latestWeight.value, 1), unit: weightUnit, date: latestWeight.date}
        : null,
      weightChange14d,
      weightGoal,
      energyTargetMode: energyPolicy?.target?.mode ?? 'fixed',
      restingEnergy: Number.isFinite(todaySummary.energy?.components?.resting)
        ? round(convertEnergy(todaySummary.energy.components.resting, 'kcal', energyUnit), 0)
        : null,
      baselineActivity: energyPolicy?.baseline ?? null,
      includeAboveBaseline: Boolean(energyPolicy?.target?.includeAboveBaseline),
    },
    streaks: {
      current: streaks.current,
      longest: streaks.longest,
      todayLogged: streaks.todayLogged,
    },
  };
}
