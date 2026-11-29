import {deletionCookie, readDeletionTicket} from '../deletion-cookie.mjs';
import {clearSession} from '../session-cookie.mjs';
import {fail, fields, string} from './shared.mjs';

export function registerDeletionRoutes(add) {
  const rangeFields = ['start', 'end', 'timeZone', 'types'];
  add('POST', '/api/account/diary-data/preview', {
    auth: 'prebody',
    noSearch: 'Invalid diary range.',
    maxBytes: 2048,
    handler: async ({api, secret, body, json}) => {
      fields(body, rangeFields);
      return json(200, await api.previewDiaryRangeRemoval(secret, body));
    },
  });
  add('POST', '/api/account/diary-data/delete', {
    auth: 'prebody',
    noSearch: 'Invalid diary range.',
    maxBytes: 4096,
    handler: async ({api, secret, body, json}) => {
      fields(body, [...rangeFields, 'ownerId', 'requestId', 'revision', 'password', 'confirmation']);
      const {ownerId, password, confirmation, ...selection} = body;
      if (confirmation !== 'delete') fail(400, 'Confirm permanent deletion of the selected diary data.');
      return json(200, await api.removeDiaryRange(secret, string(ownerId, 1, 36), string(password, 8, 256), selection));
    },
  });
  add('POST', '/api/account/deletion/prepare', {
    auth: 'prebody',
    noSearch: 'Invalid account request.',
    handler: async ({api, secret, body, headers, json}) => {
      fields(body, ['password', 'leavingReason']);
      const leavingReason = body.leavingReason === undefined ? '' : string(body.leavingReason, 0, 1000).trim();
      const prepared = await api.prepareAccountDeletion(secret, {password: string(body.password, 8, 256), ...(leavingReason ? {leavingReason} : {})});
      headers.set('Set-Cookie', deletionCookie(prepared.ticket));
      return json(200, prepared.status);
    },
  });
  add('POST', '/api/account/deletion/confirm', {
    auth: 'prebody',
    noSearch: 'Invalid account request.',
    handler: async ({api, secret, req, body, headers, json}) => {
      const ticket = readDeletionTicket(req.headers.get('cookie') ?? '');
      if (!ticket) fail(404, 'Deletion receipt not found.');
      fields(body, ['confirmation']);
      if (body.confirmation !== 'delete') fail(400, 'Confirm account deletion.');
      const result = await api.confirmAccountDeletion(secret, ticket);
      headers.set('Set-Cookie', clearSession());
      return json(result.status === 'deleted' ? 200 : 202, result);
    },
  });
  add('POST', '/api/account/deletion/status', {
    auth: 'none',
    noSearch: 'Invalid account request.',
    handler: async ({api, req, body, json}) => {
      const ticket = readDeletionTicket(req.headers.get('cookie') ?? '');
      if (!ticket) fail(404, 'Deletion receipt not found.');
      fields(body, []);
      return json(200, await api.accountDeletionStatus(ticket));
    },
  });
}
