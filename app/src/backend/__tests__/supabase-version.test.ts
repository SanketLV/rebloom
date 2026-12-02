// The late-sign-in fix depends on how supabase-js saves sessions (one key, saved before the call
// returns, nothing cached in memory). So the version is exact. Before changing it, re-read
// `_saveSession`, `_callRefreshToken` and `_getUser` in @supabase/auth-js GoTrueClient, then
// update the number here.
import pkg from '../../../package.json';

test('supabase-js is pinned to the version session.ts was written against', () => {
  expect(pkg.dependencies['@supabase/supabase-js']).toBe('2.118.0');
  expect(require('@supabase/auth-js/package.json').version).toBe('2.118.0');
});
