import { session } from './auth';
import { readState, mutate } from './db';
import { resolveIdentity, syncIdentity } from './backend';
import { cookies } from 'next/headers';
import { DEV_SIGNED_OUT, devActorEnabled, devIdentity } from './dev-actor';
export async function currentActor() {
  // devIdentity() is undefined unless BRAVELY_DEV_ACTOR is set, so the real path — session,
  // then the CNGEI lookup — is what runs everywhere else. Both feed the same syncIdentity().
  // After a local «Esci» the dev actor steps aside, so this falls through to session(): with no
  // session cookie that is a 401, the same signed-out state as in production.
  const signedOut = devActorEnabled() && (await cookies()).has(DEV_SIGNED_OUT);
  const resolved =
    (signedOut ? undefined : devIdentity()) ??
    (await resolveIdentity(await session(), await readState()));
  await mutate((s) => syncIdentity(s, resolved));
  return resolved.actor;
}
