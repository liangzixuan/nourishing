import test from 'node:test';
import assert from 'node:assert/strict';
import {buildLocalDiary} from '../scripts/package-local-diary.mjs';
import {buildLocalSettings} from '../scripts/package-local-settings.mjs';
import {initialState} from '../server/domain/workspace.mjs';
import {
 commandEndpoint,
 invalidationPrefixes,
 isAccountWritePath,
 signedReviewKind,
 resolveCommandType,
 rebindRevisionWhenUnknown,
 isSavedDefinitionCommand,
 usesNutrientTargetAck,
 isSnapshotCommand,
 overlayAccountPending,
 commandReceiptIdentities,
 DIARY_PREFIXES,
 DISPLAY_PREFIXES,
 TARGET_PREFIXES,
 LIBRARY_PREFIXES,
 FASTING_PREFIXES,
 REMINDER_PREFIXES,
 REPEAT_PREFIXES,
 SNAPSHOT_PREFIXES,
} from '../public/command-metadata.js';

await Promise.all([buildLocalDiary(), buildLocalSettings()]);
const {applyWriteToState, projectSavedDefinition, enqueueBackgroundWrite} = await import('../public/command-registry.js');

test('commandEndpoint routes specialized commands and defaults to /api/workspace/command', () => {
 assert.equal(commandEndpoint('cycle.import'), '/api/cycle/import');
 assert.equal(commandEndpoint('cycle.remove'), '/api/cycle/remove');
 assert.equal(commandEndpoint('share.import'), '/api/library/share/import');
 assert.equal(commandEndpoint('records.copy'), '/api/diary/tools/save');
 assert.equal(commandEndpoint('diary.order'), '/api/diary/tools/save');
 assert.equal(commandEndpoint('barcode.log'), '/api/barcode/save');
 assert.equal(commandEndpoint('library.retirement'), '/api/library/command');
 assert.equal(commandEndpoint('entry.ingredients.adjust'), '/api/diary/ingredients/save');
 assert.equal(commandEndpoint('entry.add'), '/api/workspace/command');
 assert.equal(commandEndpoint('dashboard.widgets'), '/api/workspace/command');
});

test('invalidationPrefixes resolves per-domain cache scopes and full-invalidation routes', () => {
 assert.equal(invalidationPrefixes('/api/backup/restore', {}), null);
 assert.equal(invalidationPrefixes('/api/imports/csv/import', {}), null);
 assert.equal(invalidationPrefixes('/api/cycle/import', {}), null);
 assert.deepEqual(invalidationPrefixes('/api/barcode/save', {}), [...LIBRARY_PREFIXES, ...DIARY_PREFIXES]);
 assert.deepEqual(invalidationPrefixes('/api/photos/save', {}), DIARY_PREFIXES);
 assert.deepEqual(invalidationPrefixes('/api/library/command', {}), LIBRARY_PREFIXES);
 assert.deepEqual(invalidationPrefixes('/api/reminders/schedule', {}), REMINDER_PREFIXES);
 assert.deepEqual(invalidationPrefixes('/api/snapshots/save', {}), SNAPSHOT_PREFIXES);
 assert.deepEqual(invalidationPrefixes('/api/workspace/command', {type: 'entry.add'}), DIARY_PREFIXES);
 assert.deepEqual(invalidationPrefixes('/api/workspace/command', {type: 'display.save'}), DISPLAY_PREFIXES);
 assert.deepEqual(invalidationPrefixes('/api/workspace/command', {type: 'dashboard.widgets'}), ['/api/dashboard', '/api/display']);
 assert.deepEqual(invalidationPrefixes('/api/workspace/command', {type: 'addMenu.save'}), ['/api/diary', '/api/display']);
 assert.deepEqual(invalidationPrefixes('/api/workspace/command', {type: 'cycle.display'}), ['/api/cycle', '/api/diary', '/api/dashboard']);
 assert.deepEqual(invalidationPrefixes('/api/workspace/command', {type: 'glucose.settings'}), ['/api/glucose-timeline', '/api/dashboard']);
 assert.deepEqual(invalidationPrefixes('/api/workspace/command', {type: 'targetPolicy.setup'}), TARGET_PREFIXES);
 assert.deepEqual(invalidationPrefixes('/api/workspace/command', {type: 'coach.preferences'}), ['/api/coach/preferences']);
 assert.deepEqual(invalidationPrefixes('/api/workspace/command', {type: 'foodSuggestion.preference'}), ['/api/food-insights/']);
 assert.deepEqual(invalidationPrefixes('/api/workspace/command', {type: 'fast.start'}), FASTING_PREFIXES);
 assert.deepEqual(invalidationPrefixes('/api/workspace/command', {type: 'favorite.set'}), LIBRARY_PREFIXES);
 assert.deepEqual(invalidationPrefixes('/api/workspace/command', {type: 'chart.save'}), ['/api/charts', '/api/dashboard']);
 assert.deepEqual(invalidationPrefixes('/api/workspace/command', {type: 'repeat.save'}), REPEAT_PREFIXES);
 assert.deepEqual(invalidationPrefixes('/api/workspace/command', {type: 'snapshot.delete'}), SNAPSHOT_PREFIXES);
 assert.equal(invalidationPrefixes('/api/workspace/command', {type: 'unknown.command'}), null);
});

test('transport classification and account pending overlay preserve command contracts', () => {
 assert.equal(isAccountWritePath('/api/account/update'), true);
 assert.equal(isAccountWritePath('/api/profile'), true);
 assert.equal(isAccountWritePath('/api/workspace/command'), false);
 assert.equal(signedReviewKind('/api/photos/save'), 'photo.log');
 assert.equal(signedReviewKind('/api/barcode/save'), 'barcode.log');
 assert.equal(signedReviewKind('/api/workspace/command'), null);
 assert.equal(resolveCommandType('/api/account/update', {name: 'Ada'}), 'account.name');
 assert.equal(resolveCommandType('/api/profile', {timeZone: 'UTC'}), 'account.profile');
 assert.equal(resolveCommandType('/api/snapshots/save', {}), 'snapshot.add');
 assert.equal(resolveCommandType('/api/note-photos/save', {}), 'note.photo.save');
 assert.equal(resolveCommandType('/api/photos/save', {}), 'photo.log');
 assert.equal(resolveCommandType('/api/workspace/command', {type: 'entry.add'}), 'entry.add');
 assert.equal(rebindRevisionWhenUnknown('snapshot.add'), true);
 assert.equal(rebindRevisionWhenUnknown('entry.add'), false);
 assert.equal(isSavedDefinitionCommand('chart.save'), true);
 assert.equal(isSavedDefinitionCommand('entry.add'), false);
 assert.equal(usesNutrientTargetAck('nutrientTarget.patch'), true);
 assert.equal(isSnapshotCommand('snapshot.delete'), true);

 const overlaid = overlayAccountPending(
  {id: 'u1', name: 'Old', profile: {timeZone: 'UTC', units: 'metric'}},
  [
   {command: {type: 'account.name', payload: {name: 'New'}}},
   {command: {type: 'account.profile', payload: {units: 'imperial'}}},
  ],
 );
 assert.deepEqual(overlaid, {id: 'u1', name: 'New', profile: {timeZone: 'UTC', units: 'imperial'}});
});

test('commandReceiptIdentities extracts identities for created records and rejects malformed multi-add receipts', () => {
 assert.deepEqual(
  commandReceiptIdentities({command: {operationId: 'op1', type: 'barcode.log'}}, {entryIds: ['e1']}),
  {op1: 'e1'},
 );
 assert.deepEqual(
  commandReceiptIdentities({command: {operationId: 'op2', type: 'library.edit', payload: {mode: 'update'}}}, {item: {id: 'f1'}}),
  {},
 );
 assert.deepEqual(
  commandReceiptIdentities({command: {operationId: 'op3', type: 'library.edit', payload: {mode: 'preserve'}}}, {item: {id: 'f2'}}),
  {op3: 'f2'},
 );
 assert.deepEqual(
  commandReceiptIdentities({command: {operationId: 'op4', type: 'note.photo.save', payload: {id: 'existing'}}}, {records: {notes: [{id: 'existing'}]}}),
  {},
 );
 assert.deepEqual(
  commandReceiptIdentities({command: {operationId: 'op5', type: 'note.photo.save', payload: {}}}, {records: {notes: [{id: 'new-note'}]}}),
  {op5: 'new-note'},
 );
 assert.throws(
  () => commandReceiptIdentities({command: {operationId: 'op6', type: 'food.multi.add', payload: {destination: {kind: 'recipe'}}}}, {records: {}}),
  /Missing multi-add recipe receipt/,
 );
 assert.throws(
  () => commandReceiptIdentities({command: {operationId: 'op7', type: 'food.multi.add', payload: {destination: {kind: 'diary'}}}, projection: {entries: [{}, {}]}}, {records: {entries: [{id: 'only-one'}]}}),
  /Incomplete multi-add entry receipt/,
 );
});

test('applyWriteToState, projectSavedDefinition, and enqueueBackgroundWrite handle domain projections cleanly', () => {
 const state = initialState();
 applyWriteToState(state, {command: {operationId: 'w1', type: 'dashboard.widgets', payload: {patch: {glucose: true}}}});
 assert.equal(state.settings.dashboard.widgets.glucose, true);
 applyWriteToState(state, {command: {operationId: 'w2', type: 'pauseLife.save', payload: {policy: {enabled: true, program: 'galveston'}}}});
 assert.deepEqual(state.settings.pauseLife, {enabled: true, program: 'galveston'});
 applyWriteToState(state, {command: {operationId: 'w3', type: 'day.complete', payload: {date: '2026-11-20', completed: true}}});
 assert.deepEqual(state.settings.completedDays, ['2026-11-20']);

 const dash = {
  dashboard: {widgets: {energy: true, glucose: false}},
  preferences: {reportWidget: 'Energy Summary'},
  summaries: {'Macro Targets': {title: 'Macros'}},
  summary: {title: 'Energy'},
 };
 const projectedDash = projectSavedDefinition('/api/dashboard?date=2026-11-20', dash, {
  command: {type: 'dashboard.preferences', payload: {patch: {reportWidget: 'Macro Targets'}}},
 });
 assert.equal(projectedDash.preferences.reportWidget, 'Macro Targets');
 assert.deepEqual(projectedDash.summary, {title: 'Macros'});

 // Coalescing an unattempted snapshot.add when snapshot.delete is queued
 const copy = {
  pending: [
   {command: {type: 'snapshot.add', operationId: 'snap-1', payload: {}}, attempted: false},
   {command: {type: 'snapshot.update', operationId: 'snap-u', payload: {id: 'snap-1'}}, attempted: false},
  ],
 };
 const deleteRow = {command: {type: 'snapshot.delete', operationId: 'snap-d', payload: {id: 'snap-1'}}};
 enqueueBackgroundWrite({next: copy, body: {type: 'snapshot.delete', payload: {id: 'snap-1'}}, projection: {}, row: deleteRow});
 assert.deepEqual(copy.pending, []);
});
