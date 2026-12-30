import {CHROME_EXECUTABLE} from './_chrome.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {chromium} from 'playwright-core';
import {pwaFixtureAssets} from './fixtures/pwa-assets.mjs';
import {createWebHandler} from '../server/http.mjs';

test('permanently rejected offline changes are stashed non-destructively and exportable from Account Data', async () => {
  const assets = await pwaFixtureAssets();
  let base, handle, browser;
  const service = {
    current: async () => ({
      id: 'fixture',
      email: 'alice@example.com',
      name: 'Alice',
      emailVerified: true,
      profile: {timeZone: 'UTC', units: 'metric'},
    }),
    display: async () => ({settings: {appLanguage: 'en', theme: 'dark'}}),
  };
  const server = createServer(async (req, res) => {
    const response = await handle(
      new Request(base + req.url, {
        method: req.method,
        headers: req.headers,
        ...(req.method === 'GET' ? {} : {body: req, duplex: 'half'}),
      }),
    );
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = 'http://127.0.0.1:' + server.address().port;
  handle = createWebHandler({config: {origin: base}, assets, service});

  const hostHtml = `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/diary-bundle.css"><body class="discover-mobile dark more-page"><main id="root"></main></body>`;
  const origGet = assets.get.bind(assets);
  assets.get = path => (path === '/test-account-data' ? {type: 'text/html', body: hostHtml} : origGet(path));

  try {
    browser = await chromium.launch({executablePath: CHROME_EXECUTABLE, headless: true});
    const context = await browser.newContext({
      viewport: {width: 412, height: 915},
      extraHTTPHeaders: {Cookie: '__Host-nourishing_session=fixture'},
    });
    const page = await context.newPage();
    await page.goto(base + '/test-account-data');

    // Empty stash: Account Data shows only the 2 standard rows with zero conflict UI.
    await page.evaluate(async () => {
      const {activateOfflineAccount} = await import('/offline-store.js');
      const {mountAccount} = await import('/account-screen.js');
      await activateOfflineAccount('fixture');
      window.mounted = mountAccount({root: document.querySelector('#root'), embedded: true, section: 'account-data'});
    });
    await page.locator('.account-data-menu').waitFor();
    assert.equal(await page.locator('.account-conflict-menu').count(), 0);

    // Queue 55 writes and discard with permanent rejection -> capped at 50, secrets & dataUrls stripped.
    const stash = await page.evaluate(async () => {
      const {readWriteCopy, persistBackgroundWrite, activateOfflineAccount} = await import('/offline-store.js');
      const {discardOfflineChange, MAX_CONFLICT_STASH} = await import('/offline-controls.js');
      let ticket = await activateOfflineAccount('fixture');
      for (let i = 0; i < MAX_CONFLICT_STASH + 5; i++) {
        const copy = await readWriteCopy();
        const opId = crypto.randomUUID();
        await persistBackgroundWrite(copy?.ticket ?? ticket, {
          path: '/api/workspace/command',
          body: {
            requestId: opId,
            revision: 'a'.repeat(64),
            type: 'note.add',
            payload: {
              date: '2026-11-15',
              text: 'Note ' + i,
              reviewToken: 'secret-token',
              dataUrl: 'data:image/jpeg;base64,AAAA',
            },
          },
          operationId: opId,
        });
        const latest = await readWriteCopy();
        await discardOfflineChange(latest, opId, Object.assign(Error('Day is completed.'), {status: 409, errorCode: 'diary.dayCompleted'}));
      }
      return (await readWriteCopy()).conflictStash;
    });

    assert.equal(stash.length, 50);
    assert.equal(stash[0].payload.text, 'Note 5');
    assert.equal(stash.at(-1).payload.text, 'Note 54');
    assert.equal('reviewToken' in stash[0].payload, false);
    assert.equal(stash[0].payload.dataUrl, '[media omitted]');
    assert.equal(stash[0].status, 409);

    // Re-mount Account Data -> export & clear controls appear; clearing removes the section.
    await page.evaluate(async () => {
      window.mounted.dispose();
      const {mountAccount} = await import('/account-screen.js');
      window.mounted = mountAccount({root: document.querySelector('#root'), embedded: true, section: 'account-data'});
    });
    await page.locator('[data-export-conflicts]').waitFor();
    assert.match(await page.locator('[data-export-conflicts]').textContent(), /50/);

    const downloadPromise = page.waitForEvent('download');
    await page.locator('[data-export-conflicts]').click();
    const download = await downloadPromise;
    assert.match(download.suggestedFilename(), /^nourishing-skipped-offline-changes-\d{4}-\d{2}-\d{2}\.json$/);

    await page.locator('[data-clear-conflicts]').click();
    await page.waitForFunction(() => !document.querySelector('.account-conflict-menu'));
    assert.equal(await page.evaluate(async () => (await (await import('/offline-store.js')).readWriteCopy()).conflictStash.length), 0);
  } finally {
    await browser?.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});
