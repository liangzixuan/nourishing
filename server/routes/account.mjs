import {parseAccountEdit} from '../account-edit.mjs';
import {captureServerError} from '../sentry.mjs';
import {sessionCookie, clearSession, sessionContext} from '../session-cookie.mjs';
import {allowClientErrorReport, credentials, fail, fields, string} from './shared.mjs';

export function registerAccountRoutes(add) {
  add('GET', '/api/account', {
    auth: 'secret',
    handler: async ({api, secret, json}) => json(200, {...(await api.current(secret)), sessionContext: sessionContext(secret)}),
  });
  add('POST', '/api/account/reauthenticate', {
    auth: 'secret',
    noSearch: 'Invalid account request.',
    handler: async ({api, secret, body, json}) => {
      fields(body, ['ownerId', 'password']);
      await api.reauthenticateAccount(secret, string(body.ownerId, 1, 128), string(body.password, 8, 256));
      return json(200, {ownerId: body.ownerId, sessionContext: sessionContext(secret)});
    },
  });
  add('POST', '/api/account/update', {
    auth: 'secret',
    noSearch: 'Invalid account request.',
    handler: async ({api, secret, body, json}) => {
      const {confirmedSession, ...edit} = fields(body, ['kind', 'name', 'email', 'password', 'oldPassword', 'confirmedSession']);
      if (confirmedSession !== undefined && confirmedSession !== sessionContext(secret)) fail(409, 'Your session changed. Reopen your account.');
      return json(200, await api.updateAccount(secret, parseAccountEdit(edit)));
    },
  });
  add('PUT', '/api/profile', {
    auth: 'none',
    handler: async ({api, secret, body, json}) => {
      fields(body, ['timeZone', 'units']);
      string(body.timeZone, 1, 100);
      try {
        new Intl.DateTimeFormat('en', {timeZone: body.timeZone});
      } catch {
        fail(400, 'Choose a valid time zone.', 'profile.invalidTimeZone');
      }
      if (!['metric', 'imperial'].includes(body.units)) fail(400, 'Choose valid units.', 'profile.invalidUnits');
      if (!secret) fail(401, 'Please sign in.');
      return json(200, await api.updateProfile(secret, {timeZone: body.timeZone, units: body.units}));
    },
  });
  add('POST', '/api/auth/register', {
    auth: 'none',
    handler: async ({api, body, headers, json}) => {
      const session = await api.register(credentials(body, true));
      headers.set('Set-Cookie', sessionCookie(session));
      return json(200, {ok: true});
    },
  });
  add('POST', '/api/auth/login', {
    auth: 'none',
    handler: async ({api, body, headers, json}) => {
      const session = await api.login(credentials(body, false));
      headers.set('Set-Cookie', sessionCookie(session));
      return json(200, {ok: true});
    },
  });
  add('POST', '/api/auth/logout', {
    auth: 'none',
    handler: async ({api, secret, body, headers, json}) => {
      fields(body, []);
      try {
        await api.logout(secret);
      } catch (error) {
        if (error.code !== 401) throw error;
      } finally {
        headers.set('Set-Cookie', clearSession());
      }
      return json(200, {ok: true});
    },
  });
  add('POST', '/api/auth/recovery', {
    auth: 'none',
    handler: async ({api, body, json}) => {
      fields(body, ['email']);
      await api.requestRecovery({email: string(body.email, 3, 320).trim()});
      return json(200, {ok: true});
    },
  });
  add('POST', '/api/auth/reset', {
    auth: 'none',
    handler: async ({api, body, headers, json}) => {
      fields(body, ['userId', 'secret', 'password']);
      await api.resetPassword({
        userId: string(body.userId, 1, 36),
        secret: string(body.secret, 1, 4096),
        password: string(body.password, 8, 256),
      });
      headers.set('Set-Cookie', clearSession());
      return json(200, {ok: true});
    },
  });
  add('POST', '/api/auth/verification', {
    auth: 'none',
    handler: async ({api, secret, body, json}) => {
      fields(body, []);
      if (!secret) fail(401, 'Please sign in.');
      await api.requestVerification(secret);
      return json(200, {ok: true});
    },
  });
  add('POST', '/api/auth/verify', {
    auth: 'none',
    handler: async ({api, body, json}) => {
      fields(body, ['userId', 'secret']);
      await api.verifyEmail({userId: string(body.userId, 1, 36), secret: string(body.secret, 1, 4096)});
      return json(200, {ok: true});
    },
  });
  add('POST', '/api/client-error', {
    auth: 'secret',
    noSearch: 'Invalid error report.',
    maxBytes: 8192,
    handler: async ({body, json}) => {
      fields(body, ['name', 'message', 'stack', 'source']);
      const err = Object.assign(Error(string(body.message, 1, 500)), {
        name: string(body.name, 1, 100),
        stack: string(body.stack, 0, 4000),
      });
      const source = string(body.source, 1, 200);
      if (allowClientErrorReport()) {
        void captureServerError(err, {service: 'client', path: source.startsWith('/') ? source : '/', status: 500});
      }
      return json(200, {ok: true});
    },
  });
}
