import {Query} from 'node-appwrite';
import {rowId} from './data-codec.mjs';

const optional = async work => {
  try {
    return await work();
  } catch (error) {
    if (error?.code === 404) return null;
    throw error;
  }
};

function exclusivelyOwnedBy(file, owner) {
  return Array.isArray(file?.$permissions) && file.$permissions.length === 1 && file.$permissions[0] === `read("user:${owner}")`;
}

async function retainedGenerationsForOwner(db, owner, database) {
  const generations = new Set();
  const head = await optional(() => db.getRow({databaseId: database, tableId: 'workspace_heads', rowId: owner}));
  if (head?.ownerId === owner && typeof head.generation === 'string' && head.generation) {
    generations.add(head.generation);
  }
  for (const tableId of ['workspace_recoveries', 'backup_reviews', 'diary_removal_jobs']) {
    let after = null;
    do {
      const page = await db.listRows({
        databaseId: database,
        tableId,
        queries: [
          Query.equal('ownerId', owner),
          Query.limit(100),
          ...(after ? [Query.cursorAfter(after)] : []),
        ],
        total: false,
      });
      for (const row of page.rows) {
        if (row.ownerId !== owner) continue;
        if (typeof row.generation === 'string' && row.generation) generations.add(row.generation);
        if (typeof row.sourceGeneration === 'string' && row.sourceGeneration) generations.add(row.sourceGeneration);
      }
      after = page.rows.length === 100 ? page.rows.at(-1).$id : null;
    } while (after);
  }
  return [...generations];
}

/**
 * Deletes private-media blobs whose (namespace, sourceId) is no longer referenced
 * by any active, retained recovery, or staging generation owned by `owner`.
 * Uses only existing primary keys and ownerId-prefixed indexes.
 */
export async function reclaimRetiredMediaFiles({db, storage, owner, database = 'nourishing', candidates = []}) {
  if (!db || !storage || typeof owner !== 'string' || !owner || !candidates.length) return 0;
  const unique = new Map();
  for (const item of candidates) {
    if (!item?.namespace || !item?.sourceId) continue;
    const expectedFileId = rowId(owner, item.namespace, item.sourceId);
    if (item.fileId && item.fileId !== expectedFileId) continue;
    unique.set(`${item.namespace}:${item.sourceId}`, {
      namespace: item.namespace,
      sourceId: item.sourceId,
      fileId: expectedFileId,
    });
  }
  if (!unique.size) return 0;

  const generations = await retainedGenerationsForOwner(db, owner, database);
  let removed = 0;
  for (const candidate of unique.values()) {
    let stillReferenced = false;
    for (const generation of generations) {
      const mediaRow = await optional(() =>
        db.getRow({
          databaseId: database,
          tableId: 'workspace_media',
          rowId: rowId(owner, generation, candidate.namespace, candidate.sourceId),
        }),
      );
      if (mediaRow) {
        stillReferenced = true;
        break;
      }
    }
    if (stillReferenced) continue;
    const file = await optional(() => storage.getFile({bucketId: 'private-media', fileId: candidate.fileId}));
    if (!file || !exclusivelyOwnedBy(file, owner)) continue;
    await optional(() => storage.deleteFile({bucketId: 'private-media', fileId: candidate.fileId}));
    removed++;
  }
  return removed;
}

/**
 * Sweeps unreferenced workspace_media rows from the active generation after a
 * snapshot/note/entry removal, then reclaims unreferenced private-media blobs.
 */
export async function reclaimActiveWorkspaceMedia({db, storage, owner, database = 'nourishing', loadState}) {
  if (!db || !storage || typeof owner !== 'string' || !owner || typeof loadState !== 'function') return {rowsRemoved: 0, filesRemoved: 0};
  const head = await optional(() => db.getRow({databaseId: database, tableId: 'workspace_heads', rowId: owner}));
  if (!head || head.ownerId !== owner) return {rowsRemoved: 0, filesRemoved: 0};
  const {state, activeReferences} = await loadState(head);
  if (!state || !activeReferences) return {rowsRemoved: 0, filesRemoved: 0};

  const mediaRows = [];
  let after = null;
  do {
    const page = await db.listRows({
      databaseId: database,
      tableId: 'workspace_media',
      queries: [
        Query.equal('ownerId', owner),
        Query.equal('generation', head.generation),
        Query.orderAsc('$id'),
        Query.limit(100),
        ...(after ? [Query.cursorAfter(after)] : []),
      ],
      total: false,
    });
    mediaRows.push(...page.rows);
    after = page.rows.length === 100 ? page.rows.at(-1).$id : null;
  } while (after);

  const unreferenced = mediaRows.filter(
    row => row.ownerId === owner && row.generation === head.generation && !activeReferences.has(`${row.namespace}:${row.sourceId}`),
  );
  if (!unreferenced.length) return {rowsRemoved: 0, filesRemoved: 0};

  const candidates = [];
  for (const row of unreferenced) {
    if (row.$id !== rowId(owner, head.generation, row.namespace, row.sourceId)) continue;
    candidates.push({id: row.$id, namespace: row.namespace, sourceId: row.sourceId, fileId: row.fileId});
  }
  if (!candidates.length) return {rowsRemoved: 0, filesRemoved: 0};

  const tx = await db.createTransaction({ttl: 60});
  try {
    await db.updateRow({
      databaseId: database,
      tableId: 'workspace_heads',
      rowId: owner,
      data: {digest: head.digest},
      transactionId: tx.$id,
    });
    const guard = await optional(() => db.getRow({databaseId: database, tableId: 'workspace_heads', rowId: owner}));
    if (!guard || guard.ownerId !== owner || guard.generation !== head.generation || guard.digest !== head.digest) {
      await db.updateTransaction({transactionId: tx.$id, rollback: true}).catch(() => {});
      return {rowsRemoved: 0, filesRemoved: 0};
    }
    for (const item of candidates) {
      await db.deleteRow({databaseId: database, tableId: 'workspace_media', rowId: item.id, transactionId: tx.$id});
    }
    await db.updateTransaction({transactionId: tx.$id, commit: true});
  } catch {
    await db.updateTransaction({transactionId: tx.$id, rollback: true}).catch(() => {});
    return {rowsRemoved: 0, filesRemoved: 0};
  }

  const filesRemoved = await reclaimRetiredMediaFiles({db, storage, owner, database, candidates});
  return {rowsRemoved: candidates.length, filesRemoved};
}
