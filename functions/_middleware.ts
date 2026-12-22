/** Test copy only: stands in for the database, and knows a single key by its hash. */
const HASH = '688a15b3d20dab0432868bcea51c1cf5a45e6854571e8926669165d1e9374b5e';
let used = 0;
export const onRequest: PagesFunction<Record<string, unknown>> = ({ env, next }) => {
  env.FAST_PASS = 'on';
  env.DB = {
    prepare: (q: string) => ({
      bind: (...v: unknown[]) => ({
        first: async () => {
          if (!v.includes(HASH)) return null;
          if (q.startsWith('UPDATE')) used += Number(v[0]);
          return used > 3_600_000 ? null : { ends_at: Date.now() + 86_400_000, limit_ms: 3_600_000, used_ms: used, revoked: 0 };
        },
        run: async () => ({}),
      }),
    }),
  };
  return next();
};
