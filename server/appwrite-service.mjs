import {withinAccountOperation} from './account-operation-context.mjs';
import {createAppwriteContext, dispatchPostMutationJobs, getMethodPolicy} from './appwrite-context.mjs';
import {buildAuthAndLifecycleMethods} from './services/auth-lifecycle.mjs';
import {buildMediaAndPhotoMethods} from './services/media-photo.mjs';
import {buildLibraryAndSearchMethods} from './services/library-search.mjs';
import {buildDiaryAndViewMethods} from './services/diary-views.mjs';

export function createAppwriteService(config, key, userAgent = '') {
  const ctx = createAppwriteContext(config, key, userAgent);
  const {requestScope, resolveAccount, lifecycle} = ctx;

  const service = {
    ...buildAuthAndLifecycleMethods(ctx),
    ...buildMediaAndPhotoMethods(ctx),
    ...buildLibraryAndSearchMethods(ctx),
    ...buildDiaryAndViewMethods(ctx),
  };

  return Object.fromEntries(
    Object.entries(service).map(([name, method]) => {
      const policy = getMethodPolicy(method);
      if (policy.independent) return [name, method];
      return [
        name,
        async (secret, ...input) => {
          const execute = async () => {
            const account = await resolveAccount(secret);
            if (policy.readOnly) {
              await ctx.checkLifecycle(account.$id);
              return method(secret, ...input);
            }
            const result = await lifecycle().run(account.$id, name, operation =>
              withinAccountOperation(operation, () => method(secret, ...input)),
            );
            void dispatchPostMutationJobs({config, key, accountId: account.$id, policy, input});
            return result;
          };
          return requestScope.getStore()
            ? execute()
            : requestScope.run({accounts: new Map(), profiles: new Map(), lifecycles: new Map()}, execute);
        },
      ];
    }),
  );
}
