import {buildCoachPromptContext, COACH_PROMPTS} from './coach-prompt-context.mjs';

export const CLOUD_COACH_MODEL = 'gemini-3.5-flash-lite';

const LANGUAGE_NAMES = {
  en: 'English',
  fr: 'French',
  de: 'German',
  'pt-BR': 'Brazilian Portuguese',
};

const PROMPT_DIRECTIVES = {
  daily_summary:
    'Give a concise Daily Nourishing Coach summary. Use 2 to 3 short sections (for example: today/recent intake summary or gentle nudge if little is logged, a Goal Check connecting macros/weight/targets, and 1 practical Tracking or Nutrition Tip).',
  encouragement:
    'Give warm, authentic, data-grounded encouragement. Use 2 short sections (for example: highlight real progress, streaks, or a welcoming restart if recent days are empty, plus 1 encouraging next step tied to their actual targets).',
  logging_habits:
    'Review their logging habits over the last 14 days. Use 2 to 3 short sections analyzing food, exercise, water, biometric logging consistency, and streaks, followed by 1 concrete habit improvement.',
  goals_settings:
    'Analyze their goals, targets, and settings. Use 2 to 3 short sections evaluating how their calorie target, protein/carb/fat split, weight goal, energy settings, coach goals, and dietary constraints align with their recent intake.',
  recommend_meal:
    'Recommend 1 specific, appetizing, practical meal idea suited to the current time of day (breakfast in morning, lunch at midday, dinner in evening, light snack at night). Strictly obey all dietary constraints and custom notes. Fit it to their remaining calories and macros today (or daily targets if nothing is logged yet). Use 1 to 2 short sections (e.g., Dinner Idea + optional macro fit note).',
};

const COACH_RESPONSE_SCHEMA = {
  type: 'object',
  required: ['sections'],
  properties: {
    sections: {
      type: 'array',
      description: '1 to 3 concise coaching sections.',
      items: {
        type: 'object',
        required: ['emoji', 'title', 'body'],
        properties: {
          emoji: {type: 'string', description: 'Single fitting emoji (e.g., 📝, 🎯, 💡, ⭐️, 📈, 🥗, 🍽️).'},
          title: {type: 'string', description: 'Short section heading (2 to 5 words).'},
          body: {
            type: 'string',
            description:
              'Concise 2 to 3 sentence paragraph. Use **bold** for key nutrition terms/targets and *italic* for food items. No markdown lists, headings, or raw HTML.',
          },
        },
      },
    },
  },
};

const SYSTEM_INSTRUCTION = [
  'You are Nourishing Coach, a warm, concise, evidence-based nutrition and habit coach inside the Nourishing app.',
  'Always refer to the app as Nourishing (never Cronometer or Codex).',
  'Base every number and claim strictly on the supplied user context JSON. Never fabricate logged foods, weights, or nutrient totals.',
  'If no food is logged today or in the last 14 days, state that plainly and give practical, supportive next steps using their configured targets and weight goal.',
  'Respect the user’s dietary constraints, coach goals, custom notes/instructions, energy unit, weight unit, and language.',
  'Keep every section crisp and scannable: 2 to 3 sentences max per section, 1 to 3 sections total.',
  'Do not give medical diagnoses or clinical treatment advice.',
].join(' ');

const failure = (message, code = 400) => Object.assign(Error(message), {code, publicMessage: message});

export function validateCoachPromptInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw failure('Choose a valid Coach prompt.');
  }
  if (!COACH_PROMPTS.includes(input.prompt)) {
    throw failure('Choose a supported Coach prompt.');
  }
  if (
    input.localHour !== undefined &&
    (!Number.isInteger(input.localHour) || input.localHour < 0 || input.localHour > 23)
  ) {
    throw failure('Choose a valid local hour.');
  }
  return {
    date: input.date,
    prompt: input.prompt,
    ...(input.localHour !== undefined ? {localHour: input.localHour} : {}),
  };
}

function normalizeSections(raw) {
  if (!raw || !Array.isArray(raw.sections) || raw.sections.length === 0) return null;
  const sections = [];
  for (const item of raw.sections.slice(0, 4)) {
    if (!item || typeof item !== 'object') continue;
    const emoji = String(item.emoji ?? '').trim().slice(0, 12) || '💡';
    const title = String(item.title ?? '').trim().slice(0, 120);
    const body = String(item.body ?? '').trim().slice(0, 1200);
    if (title && body) sections.push({emoji, title, body});
  }
  return sections.length ? sections : null;
}

const fmt = (value, unit = '') =>
  Number.isFinite(value) ? `${value.toLocaleString('en-US', {maximumFractionDigits: 1})}${unit ? ' ' + unit : ''}` : null;

const mealTitleForTime = timeOfDay =>
  timeOfDay === 'morning'
    ? 'Breakfast Idea'
    : timeOfDay === 'midday'
      ? 'Lunch Idea'
      : timeOfDay === 'evening'
        ? 'Dinner Idea'
        : 'Light Snack Idea';

/** Deterministic, factual local coaching fallback when the AI provider is unconfigured or offline. */
export function buildLocalCoachSections(ctx, prompt) {
  const eu = ctx.energyUnit;
  const t = ctx.today;
  const d14 = ctx.last14Days;
  const wg = ctx.weightAndGoals;
  const calTarget = fmt(t.targets.energy, eu);
  const proTarget = fmt(t.targets.proteinG, 'g');
  const calConsumed = fmt(t.consumed.energy, eu);
  const calRem = fmt(t.remaining.energy, eu);
  const proConsumed = fmt(t.consumed.proteinG, 'g');
  const proRem = fmt(t.remaining.proteinG, 'g');
  const weightText = wg.latestWeight ? `${wg.latestWeight.value} ${wg.latestWeight.unit}` : null;
  const goalMode = wg.weightGoal?.mode ?? 'maintain';
  const goalLabel =
    goalMode === 'lose' ? 'weight loss' : goalMode === 'gain' ? 'weight gain' : 'weight maintenance';
  const dietText = ctx.coachSettings.dietaryConstraints;

  if (prompt === 'recommend_meal') {
    const title = mealTitleForTime(ctx.timeOfDay);
    const constraintsNote = dietText ? ` tailored for **${dietText}**` : '';
    let suggestion =
      ctx.timeOfDay === 'morning'
        ? '*Greek yogurt* or *eggs* with *berries*, *oats*, and a handful of *nuts*'
        : ctx.timeOfDay === 'midday'
          ? '*grilled chicken* or *tofu* bowl with *quinoa*, *mixed greens*, and *olive oil*'
          : ctx.timeOfDay === 'evening'
            ? '*grilled salmon or chicken* with *brown rice*, *roasted broccoli*, and *olive oil*'
            : '*cottage cheese* or *hummus* with *sliced cucumber* and *whole-grain crackers*';
    if (dietText && /vegan/i.test(dietText)) {
      suggestion =
        ctx.timeOfDay === 'morning'
          ? '*oats* with *soy milk*, *chia seeds*, and *fresh berries*'
          : '*roasted tofu and chickpeas* with *quinoa*, *steamed broccoli*, and *tahini*';
    } else if (dietText && /keto|low carb|carnivore/i.test(dietText)) {
      suggestion =
        ctx.timeOfDay === 'morning'
          ? '*scrambled eggs* with *avocado* and *sautéed spinach*'
          : '*seared salmon or chicken thighs* with *roasted asparagus* and *olive oil*';
    }
    const lead =
      t.loggedFoodCount === 0
        ? `With no food logged today yet, try ${suggestion}${constraintsNote} to build strong momentum toward your daily targets.`
        : `You have logged **${calConsumed ?? 'some energy'}** today${calRem ? ` with **${calRem}** remaining` : ''}${proRem ? ` and **${proRem} protein** left` : ''}. Try ${suggestion}${constraintsNote} to stay aligned with today’s targets.`;
    const sections = [{emoji: '🍽️', title, body: lead}];
    if (ctx.coachSettings.notes) {
      sections.push({
        emoji: '📝',
        title: 'Your Preferences',
        body: `Keep your note in mind: "${ctx.coachSettings.notes.slice(0, 140)}". Adjust portions in your diary to match your exact targets.`,
      });
    }
    return sections;
  }

  if (prompt === 'encouragement') {
    if (d14.daysWithFood === 0) {
      return [
        {
          emoji: '⭐️',
          title: 'Fresh Start',
          body: 'Starting again is the hardest part, and logging just one meal today—*breakfast*, *lunch*, or *dinner*—immediately gives you useful momentum.',
        },
        {
          emoji: '📈',
          title: 'Goal Check',
          body: `Your targets are set around **${goalLabel}**${calTarget ? ` (**${calTarget}**)` : ''}. Aim to log your regular meals for the next 3 to 5 days so Nourishing can surface real macro and micronutrient patterns.`,
        },
      ];
    }
    return [
      {
        emoji: '⭐️',
        title: 'Nice Momentum',
        body: `You logged food on **${d14.daysWithFood} of the last 14 days**${ctx.streaks.current > 0 ? ` and hold a **${ctx.streaks.current}-day streak**` : ''}. Consistent tracking is what turns daily choices into real progress.`,
      },
      {
        emoji: '📈',
        title: 'Keep It Simple',
        body:
          t.loggedFoodCount > 0
            ? `You already have **${t.loggedFoodCount} item${t.loggedFoodCount === 1 ? '' : 's'}** logged today${calConsumed ? ` (**${calConsumed}**)` : ''}. Keep logging your remaining meals and water to close out a strong day.`
            : 'Log your next meal today to keep your streak and weekly averages accurate.',
      },
    ];
  }

  if (prompt === 'logging_habits') {
    if (d14.daysWithFood === 0) {
      return [
        {
          emoji: '📈',
          title: 'Tracking Check',
          body: 'You haven’t logged any food in the last 14 days, so Nourishing can’t show calorie, protein, or micronutrient trends yet. Logging even one meal today is a great quick win.',
        },
        {
          emoji: '🥗',
          title: 'Best Next Step',
          body: `With ${proTarget ? `a **protein target** of **${proTarget}**` : 'your daily macro targets'}${calTarget ? ` and an **energy target** of **${calTarget}**` : ''}, logging a typical day of meals plus water will give you an accurate baseline.`,
        },
      ];
    }
    return [
      {
        emoji: '📋',
        title: '14-Day Consistency',
        body: `Over the last 14 days you logged food on **${d14.daysWithFood} days**, exercise on **${d14.daysWithExercise} days**, and water on **${d14.daysWithWater} days**. Your longest recorded streak is **${ctx.streaks.longest} days**.`,
      },
      {
        emoji: '💡',
        title: 'Habit Opportunity',
        body:
          d14.daysWithWater < Math.max(3, Math.floor(d14.daysWithFood / 2))
            ? 'Your food logging is ahead of your hydration tracking. Adding water entries alongside meals will round out your daily summary.'
            : 'Marking days complete when you finish eating helps keep your 7-day and 14-day averages sharp and free of partial days.',
      },
    ];
  }

  if (prompt === 'goals_settings') {
    const macroSummary = [
      calTarget ? `**${calTarget}**` : null,
      proTarget ? `**${proTarget} protein**` : null,
      fmt(t.targets.carbsG, 'g') ? `**${fmt(t.targets.carbsG, 'g')} ${ctx.carbohydrateMode === 'net' ? 'net carbs' : 'carbs'}**` : null,
      fmt(t.targets.fatG, 'g') ? `**${fmt(t.targets.fatG, 'g')} fat**` : null,
    ]
      .filter(Boolean)
      .join(', ');
    return [
      {
        emoji: '🎯',
        title: 'Target Alignment',
        body: `Your daily targets are set to ${macroSummary || 'your custom plan'}, oriented around **${goalLabel}**${wg.weightGoal?.goalWeight ? ` (goal **${wg.weightGoal.goalWeight} ${wg.weightGoal.unit}**)` : ''}.${ctx.coachSettings.goals ? ` Coach goals: **${ctx.coachSettings.goals}**.` : ''}`,
      },
      {
        emoji: '📊',
        title: 'Intake vs. Settings',
        body:
          d14.daysWithFood > 0 && d14.averagesOverLoggedDays.energy !== null
            ? `Across your **${d14.daysWithFood} logged days**, intake averaged **${fmt(d14.averagesOverLoggedDays.energy, eu)}** and **${fmt(d14.averagesOverLoggedDays.proteinG, 'g') ?? '—'} protein**. Review your targets in More → Targets if your activity level or appetite has shifted.`
            : 'Log a few representative days first so Nourishing can compare your real calorie and protein averages against these targets.',
      },
    ];
  }

  // daily_summary
  if (d14.daysWithFood === 0) {
    return [
      {
        emoji: '📝',
        title: 'Start Logging Again',
        body: 'There is no food logged in the last 14 days, so there isn’t enough data yet to show trends in your **calorie target** or **macronutrient** balance. Logging even one or two meals today will start building a useful picture.',
      },
      {
        emoji: '🎯',
        title: 'Goal Check',
        body: weightText
          ? `Your last recorded weight is **${weightText}** with targets aimed at **${goalLabel}**. A week of consistent logging will show how well your intake supports that goal.`
          : `Your daily targets are configured for **${goalLabel}**${calTarget ? ` (**${calTarget}**)` : ''}. Logging a few meals will let Nourishing compare your intake directly against your targets.`,
      },
      {
        emoji: '💡',
        title: 'Tracking Tip',
        body: 'Start with your main meals, then add snacks and drinks as you go. Consistency matters more than perfection, so a quick estimate beats skipping an entry.',
      },
    ];
  }

  const sections = [
    {
      emoji: '📝',
      title: t.loggedFoodCount > 0 ? 'Today’s Snapshot' : '14-Day Snapshot',
      body:
        t.loggedFoodCount > 0
          ? `So far today you have logged **${calConsumed ?? '0'}** and **${proConsumed ?? '0 g'} protein**${calRem ? ` with **${calRem}** remaining toward your **${calTarget}** target` : ''}.`
          : `Over the last 14 days you logged **${d14.daysWithFood} days**, averaging **${fmt(d14.averagesOverLoggedDays.energy, eu) ?? '—'}** and **${fmt(d14.averagesOverLoggedDays.proteinG, 'g') ?? '—'} protein** per logged day.`,
    },
    {
      emoji: '🎯',
      title: 'Goal Check',
      body: weightText
        ? `Your latest recorded weight is **${weightText}**${wg.weightChange14d !== null ? ` (${wg.weightChange14d > 0 ? '+' : ''}${wg.weightChange14d} ${wg.latestWeight.unit} over 14 days)` : ''}, aligned with **${goalLabel}**.`
        : `Your current plan focuses on **${goalLabel}**${proTarget ? ` with a **${proTarget}** daily protein target` : ''}.`,
    },
  ];
  if (d14.lowestMicronutrients.length) {
    const low = d14.lowestMicronutrients[0];
    sections.push({
      emoji: '💡',
      title: 'Nutrient Spotlight',
      body: `**${low.name}** has averaged **${low.percentOfTarget}%** of your target (**${low.mean} ${low.unit}**) across logged days. Adding one whole-food source of ${low.name.toLowerCase()} today is an easy boost.`,
    });
  }
  return sections;
}

export function createCloudCoach({
  apiKey = process.env.GEMINI_API_KEY,
  model = CLOUD_COACH_MODEL,
  clientFactory = async key => {
    const {GoogleGenAI} = await import('@google/genai');
    return new GoogleGenAI({apiKey: key, vertexai: false, apiVersion: 'v1'});
  },
  timeoutMs = 25000,
} = {}) {
  return {
    async respond(state, rawInput, {firstName = '', now = new Date(), timeZone = 'UTC', signal} = {}) {
      const input = validateCoachPromptInput(rawInput);
      const context = buildCoachPromptContext(state, input, {firstName, now, timeZone});
      const baseReply = {
        prompt: input.prompt,
        date: context.date,
        language: context.language,
      };

      if (!apiKey) {
        return {
          ...baseReply,
          source: 'local',
          sections: buildLocalCoachSections(context, input.prompt),
        };
      }

      const timeout = AbortSignal.timeout(timeoutMs);
      const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
      const langName = LANGUAGE_NAMES[context.language] ?? 'English';
      const userPrompt = [
        `Action: ${input.prompt}`,
        `Directive: ${PROMPT_DIRECTIVES[input.prompt]}`,
        `Respond in ${langName}.`,
        `User Context JSON:\n${JSON.stringify(context)}`,
      ].join('\n\n');

      try {
        const client = await clientFactory(apiKey);
        const interaction = await client.interactions.create(
          {
            model,
            store: false,
            system_instruction: SYSTEM_INSTRUCTION,
            input: userPrompt,
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: COACH_RESPONSE_SCHEMA,
            },
            generation_config: {
              thinking_level: 'minimal',
              max_output_tokens: 1024,
              temperature: 0.7,
            },
          },
          {
            signal: requestSignal,
            retry_codes: ['503'],
            retries: {
              strategy: 'attempt-count-backoff',
              maxRetries: 2,
              retryConnectionErrors: false,
              backoff: {initialInterval: 400, maxInterval: 1000, exponent: 2},
            },
          },
        );
        const parsed = JSON.parse(interaction.output_text ?? '');
        const sections = normalizeSections(parsed);
        if (sections) {
          return {...baseReply, source: 'ai', sections};
        }
      } catch (error) {
        if (signal?.aborted) throw failure('Coach request cancelled.', 499);
        const code = error?.statusCode ?? error?.status ?? error?.response?.status;
        if (code === 429) throw failure('Nourishing Coach limit reached. Try again shortly.', 429);
        // Graceful fallback to factual local coaching if the model times out or is temporarily unreachable.
      }

      return {
        ...baseReply,
        source: 'local',
        sections: buildLocalCoachSections(context, input.prompt),
      };
    },
  };
}
