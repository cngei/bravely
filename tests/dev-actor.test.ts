import { afterEach, describe, expect, it } from 'vitest';
import { devIdentity } from '../lib/dev-actor';
import { dashboard } from '../lib/domain';
import { syncIdentity } from '../lib/backend';
import { initialState } from '../lib/model';

describe('BRAVELY_DEV_ACTOR', () => {
  afterEach(() => {
    delete process.env.BRAVELY_DEV_ACTOR;
  });

  it('visitor signs in with no troop, so the dashboard offers no patrol', () => {
    process.env.BRAVELY_DEV_ACTOR = 'visitor';
    const resolved = devIdentity()!;
    expect(resolved.actor).toMatchObject({ role: 'explorer', troopIds: [], explorerTroopIds: [] });
    const s = initialState();
    syncIdentity(s, resolved);
    expect(dashboard(s, resolved.actor)).toMatchObject({ inTroop: false, joinablePatrols: [] });
  });

  it('refuses a value it does not know', () => {
    process.env.BRAVELY_DEV_ACTOR = 'guest';
    expect(() => devIdentity()).toThrow(/visitor/);
  });
});
