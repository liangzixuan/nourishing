import {Worker} from 'node:worker_threads';

export const MAX_CONCURRENT_RECIPE_WORKERS = 2;
export const MAX_QUEUED_RECIPE_WORKERS = 8;
const DEFAULT_QUEUE_WAIT_MS = 4000;

let activeWorkers = 0;
const waitingQueue = [];

function busyError() {
  return Object.assign(Error('Another structured recipe is being read. Retry when it finishes.'), {status: 503});
}

async function acquireWorkerSlot(waitTimeoutMs = DEFAULT_QUEUE_WAIT_MS) {
  if (activeWorkers < MAX_CONCURRENT_RECIPE_WORKERS) {
    activeWorkers++;
    return releaseWorkerSlot;
  }
  if (waitingQueue.length >= MAX_QUEUED_RECIPE_WORKERS || waitTimeoutMs <= 0) {
    throw busyError();
  }
  const {promise, resolve, reject} = Promise.withResolvers();
  const entry = {
    grant() {
      clearTimeout(entry.timer);
      resolve(releaseWorkerSlot);
    },
    timer: setTimeout(() => {
      const idx = waitingQueue.indexOf(entry);
      if (idx !== -1) waitingQueue.splice(idx, 1);
      reject(busyError());
    }, waitTimeoutMs),
  };
  waitingQueue.push(entry);
  return promise;
}

function releaseWorkerSlot() {
  const next = waitingQueue.shift();
  if (next) {
    next.grant();
    return;
  }
  activeWorkers = Math.max(0, activeWorkers - 1);
}

/** Bounded parser worker pool per server process; termination completes before each slot is released. */
export async function expandRecipeJsonLd(documents, baseIRI, {queueWaitMs = DEFAULT_QUEUE_WAIT_MS} = {}) {
  if (Buffer.byteLength(JSON.stringify(documents)) > 5000000) {
    throw Object.assign(Error('Recipe JSON-LD input exceeds 5 MB.'), {status: 400});
  }
  const release = await acquireWorkerSlot(queueWaitMs);
  let worker, timer;
  try {
    worker = new Worker(new URL('./recipe-jsonld-worker.mjs', import.meta.url), {
      workerData: {documents, baseIRI},
      resourceLimits: {maxOldGenerationSizeMb: 128, stackSizeMb: 4},
    });
    return await new Promise((resolve, reject) => {
      const fail = message => reject(Object.assign(Error(message), {status: 400}));
      timer = setTimeout(() => fail('Recipe JSON-LD parsing exceeded 15 seconds. Paste a smaller recipe source.'), 15000);
      worker.once('error', () => fail('Recipe JSON-LD exceeded its parser resources or could not be read.'));
      worker.once('exit', code => fail('Recipe JSON-LD parser ended before returning a result (exit ' + code + ').'));
      worker.once('message', value => (value?.ok === true ? resolve(value) : fail(value?.error || 'Recipe JSON-LD parser returned no result.')));
    });
  } finally {
    clearTimeout(timer);
    try {
      if (worker) await worker.terminate();
    } finally {
      release();
    }
  }
}
