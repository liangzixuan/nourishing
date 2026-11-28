import test from 'node:test';
import assert from 'node:assert/strict';
import {initialState, act} from '../server/domain/workspace.mjs';
import {buildCoachPromptContext, COACH_PROMPTS} from '../server/coach-prompt-context.mjs';
import {createCloudCoach, CLOUD_COACH_MODEL} from '../server/cloud-coach.mjs';

const day = '2026-11-28';
const now = new Date('2026-11-28T18:30:00Z');

function sampleState() {
  const state = initialState();
  state.foods.push({
    id: 'chicken',
    name: 'Grilled Chicken Breast',
    serving: '100 g',
    grams: 100,
    nutrients: {calories: 165, protein: 31, carbs: 0, fat: 3.6, fiber: 0, potassium: 256},
  });
  act(state, 'entry.add', {date: day, time: '12:15', group: 'Lunch', foodId: 'chicken', quantity: 200, unit: 'g'});
  state.biometrics.push({id: 'w1', date: day, time: '07:30', type: 'Weight', unit: 'lb', value: 165});
  state.settings.coachPreferences = {
    goals: 'Build Muscle, Health',
    dietaryPreferences: 'Dairy Free',
    notes: 'Remind me if fiber is low',
  };
  return state;
}

test('buildCoachPromptContext captures today, 14-day habits, weight, and coach settings', () => {
  const ctx = buildCoachPromptContext(
    sampleState(),
    {date: day, localHour: 18},
    {firstName: 'Eric Liang', now, timeZone: 'UTC'},
  );
  assert.equal(ctx.firstName, 'Eric');
  assert.equal(ctx.timeOfDay, 'evening');
  assert.equal(ctx.today.loggedFoodCount, 1);
  assert.equal(ctx.today.foods[0].name, 'Grilled Chicken Breast');
  assert.equal(ctx.today.consumed.proteinG, 62);
  assert.equal(ctx.last14Days.daysWithFood, 1);
  assert.equal(ctx.weightAndGoals.latestWeight.value, 165);
  assert.equal(ctx.coachSettings.goals, 'Build Muscle, Health');
  assert.equal(ctx.coachSettings.dietaryConstraints, 'Dairy Free');
  assert.equal(ctx.coachSettings.notes, 'Remind me if fiber is low');
});

test('createCloudCoach calls Gemini Interactions API with structured output and honors model response', async () => {
  let captured = null;
  const coach = createCloudCoach({
    apiKey: 'fixture-key',
    clientFactory: async key => {
      assert.equal(key, 'fixture-key');
      return {
        interactions: {
          create: async (params, options) => {
            captured = {params, options};
            return {
              status: 'completed',
              output_text: JSON.stringify({
                sections: [
                  {emoji: '🍽️', title: 'Dinner Idea', body: 'Try *grilled salmon* with **roasted broccoli** and quinoa.'},
                ],
              }),
            };
          },
        },
      };
    },
  });
  const reply = await coach.respond(
    sampleState(),
    {date: day, prompt: 'recommend_meal', localHour: 18},
    {firstName: 'Eric', now, timeZone: 'UTC'},
  );
  assert.equal(reply.source, 'ai');
  assert.equal(reply.prompt, 'recommend_meal');
  assert.equal(reply.sections.length, 1);
  assert.equal(reply.sections[0].emoji, '🍽️');
  assert.equal(reply.sections[0].title, 'Dinner Idea');
  assert.equal(captured.params.model, CLOUD_COACH_MODEL);
  assert.equal(captured.params.store, false);
  assert.equal(captured.params.response_format.mime_type, 'application/json');
  assert.match(captured.params.system_instruction, /Nourishing Coach/);
  assert.match(captured.params.input, /Dairy Free/);
  assert.match(captured.params.input, /Remind me if fiber is low/);
});

test('createCloudCoach falls back cleanly when unconfigured or provider fails, and propagates 429', async () => {
  const localCoach = createCloudCoach({apiKey: ''});
  for (const prompt of COACH_PROMPTS) {
    const emptyReply = await localCoach.respond(initialState(), {date: day, prompt, localHour: 9}, {firstName: 'Eric', now});
    assert.equal(emptyReply.source, 'local');
    assert.ok(emptyReply.sections.length >= 1);
    const populatedReply = await localCoach.respond(sampleState(), {date: day, prompt, localHour: 19}, {firstName: 'Eric', now});
    assert.equal(populatedReply.source, 'local');
    assert.ok(populatedReply.sections.length >= 1);
  }

  const failingCoach = createCloudCoach({
    apiKey: 'fixture-key',
    clientFactory: async () => ({
      interactions: {
        create: async () => {
          throw {statusCode: 503, message: 'Temporary outage'};
        },
      },
    }),
  });
  const fallback = await failingCoach.respond(sampleState(), {date: day, prompt: 'daily_summary'}, {firstName: 'Eric', now});
  assert.equal(fallback.source, 'local');
  assert.ok(fallback.sections.length >= 2);

  const limitedCoach = createCloudCoach({
    apiKey: 'fixture-key',
    clientFactory: async () => ({
      interactions: {
        create: async () => {
          throw {statusCode: 429, message: 'Quota exceeded'};
        },
      },
    }),
  });
  await assert.rejects(() => limitedCoach.respond(sampleState(), {date: day, prompt: 'daily_summary'}), {code: 429});
  await assert.rejects(() => localCoach.respond(sampleState(), {date: day, prompt: 'unknown_action'}), {code: 400});
  await assert.rejects(() => localCoach.respond(sampleState(), {date: day, prompt: 'daily_summary', localHour: 99}), {code: 400});
});
