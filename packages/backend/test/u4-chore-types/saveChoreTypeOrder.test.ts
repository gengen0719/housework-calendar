import type { ChoreType } from '@housework/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { setupWorld } from '../u1-skeleton-family/helpers/world';
import { bodyOf, call, FAMILY_ID, seedFamily, seedUser } from '../u2-invitation/helpers/seed';
import { OTHER_FAMILY_ID, seedChoreType } from './helpers/seed';

const path = '/v1/chore-types';
const input = { purpose: 'regular', active: true, choreTypeIds: ['second', 'first'] };

describe('お手伝いの表示順', () => {
  let world: ReturnType<typeof setupWorld>;

  beforeEach(() => {
    world = setupWorld();
    process.env.ENTRY = 'api';
    seedFamily(world.families);
    seedUser(world.users, 'mother', { familyId: FAMILY_ID, role: 'admin' });
    seedUser(world.users, 'taro', { familyId: FAMILY_ID, role: 'child' });
    seedChoreType(world.choreTypes, { choreTypeId: 'first', name: '皿洗い' });
    seedChoreType(world.choreTypes, { choreTypeId: 'second', name: '洗濯' });
  });

  async function listIds() {
    const response = await call('GET', path, { person: 'taro' });
    expect(response.statusCode).toBe(200);
    return bodyOf<ChoreType[]>(response).map((type) => type.choreTypeId);
  }

  it('保存した順を家族に返し、新しい種類は同じグループの末尾に表示する', async () => {
    expect(await listIds()).toEqual(['first', 'second']);
    const saved = await call('PUT', path, { person: 'mother', body: input });
    expect(saved.statusCode).toBe(204);
    expect(await listIds()).toEqual(['second', 'first']);

    seedChoreType(world.choreTypes, { choreTypeId: 'added', name: '買い物' });
    seedChoreType(world.choreTypes, { choreTypeId: 'off-a', name: '掃除', active: false });
    seedChoreType(world.choreTypes, { choreTypeId: 'off-b', name: '片付け', active: false });
    const inactive = await call('PUT', path, {
      person: 'mother',
      body: { ...input, active: false, choreTypeIds: ['off-b', 'off-a'] },
    });
    expect(inactive.statusCode).toBe(204);
    expect(await listIds()).toEqual(['second', 'first', 'added', 'off-b', 'off-a']);
  });

  it('子供の操作、重複、別の家族の種類を含む並びを拒否する', async () => {
    seedChoreType(world.choreTypes, {
      familyId: OTHER_FAMILY_ID,
      choreTypeId: 'other',
      name: '風呂掃除',
    });
    const child = await call('PUT', path, { person: 'taro', body: input });
    expect(child.statusCode).toBe(403);
    const duplicate = await call('PUT', path, {
      person: 'mother',
      body: { ...input, choreTypeIds: ['first', 'first'] },
    });
    expect(duplicate.statusCode).toBe(422);
    const otherFamily = await call('PUT', path, {
      person: 'mother',
      body: { ...input, choreTypeIds: ['second', 'other'] },
    });
    expect(otherFamily.statusCode).toBe(409);
    expect(await listIds()).toEqual(['first', 'second']);
  });
});
