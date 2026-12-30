import {Account, Users, TablesDB, ID} from 'node-appwrite';
import {editAccount} from '../account-edit.mjs';
import {createDiaryRangeRemovalStore} from '../diary-range-removal-store.mjs';
import {confirmAccountPassword} from '../account-password.mjs';
import {independent, readOnly, mutatesReminders, mapViewError} from '../appwrite-context.mjs';

export function buildAuthAndLifecycleMethods(ctx) {
  const {config, requestScope, anonymous, elevated, session, resolveAccount, ensureProfile, profileArgs, profileData, lifecycle, deletion, budget, login} = ctx;
  return {
    withRequest: independent(fn => requestScope.run({accounts: new Map(), profiles: new Map(), lifecycles: new Map()}, fn)),
    authenticate: independent(async secret => {
      await resolveAccount(secret);
    }),
    previewDiaryRangeRemoval: async (secret, input) => {
      const account = await resolveAccount(secret);
      const store = createDiaryRangeRemovalStore({db: new TablesDB(elevated()), ownerId: account.$id});
      try {
        return {...await store.preview(input), ownerId: account.$id};
      } catch (error) {
        mapViewError(error);
      }
    },
    removeDiaryRange: mutatesReminders(async (secret, expectedOwner, password, input) => {
      const account = await resolveAccount(secret);
      if (account.$id !== expectedOwner) throw Object.assign(Error('Your account changed. Open Account Data again.'), {code: 409, publicMessage: 'Your account changed. Open Account Data again.'});
      await confirmAccountPassword({account, password, budget, auth: new Account(elevated()), users: new Users(elevated())});
      const store = createDiaryRangeRemovalStore({db: new TablesDB(elevated()), ownerId: account.$id});
      try {
        return await store.remove(input);
      } catch (error) {
        mapViewError(error);
      }
    }, {scheduler: true}),
    reauthenticateAccount: async (secret, ownerId, password) => {
      const account = await resolveAccount(secret);
      if (account.$id !== ownerId) throw Object.assign(Error('Your account changed. Reopen your account.'), {code: 409, publicMessage: 'Your account changed. Reopen your account.'});
      await confirmAccountPassword({account, password, budget, auth: new Account(elevated()), users: new Users(elevated())});
    },
    prepareAccountDeletion: independent(async (secret, {password, leavingReason}) => {
      const account = await resolveAccount(secret);
      await confirmAccountPassword({account, password, budget, auth: new Account(elevated()), users: new Users(elevated())});
      return deletion().prepare(account.$id, leavingReason);
    }),
    confirmAccountDeletion: independent(async (secret, ticket) => deletion().begin(ticket, (await resolveAccount(secret)).$id)),
    accountDeletionStatus: independent(async ticket => deletion().status(ticket, {advance: true})),
    updateAccount: async (secret, input) => editAccount(new Account(session(secret)), input),
    login: independent(login),
    register: independent(async ({email, password, name}) => {
      const account = await anonymous().create({userId: ID.unique(), email, password, name});
      await lifecycle().initialize(account.$id);
      return login({email, password});
    }),
    current: readOnly(async secret => {
      const account = await resolveAccount(secret);
      return {
        id: account.$id,
        email: account.email,
        name: account.name,
        emailVerified: account.emailVerification,
        profile: await ensureProfile(secret, account),
      };
    }),
    updateProfile: async (secret, profileInput) => {
      const account = await resolveAccount(secret);
      await ensureProfile(secret, account);
      const updated = profileData(await new TablesDB(elevated()).updateRow({...profileArgs(account.$id), data: profileInput}));
      requestScope.getStore()?.profiles.set(`${secret}:${account.$id}`, updated);
      return updated;
    },
    logout: independent(async secret => {
      if (secret) await new Account(session(secret)).deleteSession({sessionId: 'current'});
    }),
    requestRecovery: independent(async ({email}) => {
      try {
        await anonymous().createRecovery({email, url: `${config.origin}/reset-password`});
      } catch (error) {
        if (!['user_not_found', 'user_invalid_credentials'].includes(error.type)) throw error;
      }
    }),
    resetPassword: independent(async resetInput => {
      await anonymous().updateRecovery(resetInput);
    }),
    requestVerification: async secret => {
      await new Account(session(secret)).createVerification({url: `${config.origin}/verify-email`});
    },
    verifyEmail: independent(async verifyInput => {
      await anonymous().updateVerification(verifyInput);
    }),
  };
}
