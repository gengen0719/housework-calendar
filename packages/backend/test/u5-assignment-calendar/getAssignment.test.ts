import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PERFECT_COMPLETION_BONUS_MAX, type AssignmentView } from '@housework/shared';
import { bodyOf } from '../u2-invitation/helpers/seed';
import { CHILDREN, CHORES, PEOPLE, seedAssignment, seedHousehold } from './helpers/seed';
import {
  beginScenario,
  endScenario,
  errorOf,
  rule,
  MONDAY,
  NOON,
  seedToday,
  THURSDAY,
  type ScenarioState,
} from './helpers/scenario';
import { callAs, calendarKey, assignmentSk } from './helpers/seed';
import { FAKE_ADMIN_USER_ID, FAKE_OTHER_FAMILY_ID } from '../fixtures/fakeSecrets';

let state: ScenarioState;

beforeEach(() => {
  state = beginScenario();
  seedHousehold(state.world);
});
afterEach(() => {
  endScenario();
  vi.restoreAllMocks();
});

const path = (month: string) => `/v1/months/${month}/assignment`;

describe('GET /v1/months/:month/assignment（今の割り当て）', () => {
  it('割り当てがない月は exists が false で行は空', async () => {
    const response = await callAs('mother', 'GET', path('2027-01'));
    expect(response.statusCode).toBe(200);
    expect(bodyOf<AssignmentView>(response)).toEqual({
      month: '2027-01',
      rules: [],
      exists: false,
      perfectCompletionBonuses: {},
    });
  });

  it('保存された割り当てを、整えた形で返す（子供も読める）', async () => {
    seedAssignment(state.world.calendar, '2027-01', [
      rule('dishes', 'taro', [THURSDAY, MONDAY]),
      rule('laundry', 'hanako', [MONDAY]),
    ]);
    const response = await callAs('taro', 'GET', path('2027-01'));
    expect(response.statusCode).toBe(200);
    expect(bodyOf<AssignmentView>(response)).toEqual({
      month: '2027-01',
      exists: true,
      perfectCompletionBonuses: {},
      rules: [
        {
          choreTypeId: CHORES.dishes.choreTypeId,
          childUserId: CHILDREN.taro.userId,
          weekdays: [MONDAY, THURSDAY],
        },
        {
          choreTypeId: CHORES.laundry.choreTypeId,
          childUserId: CHILDREN.hanako.userId,
          weekdays: [MONDAY],
        },
      ],
    });
  });

  it('行が 0 行の割り当ては exists が true で、旧形式のボーナスは読み込まない', async () => {
    seedAssignment(state.world.calendar, '2027-01', []);
    const key = calendarKey(assignmentSk('2027-01'));
    state.world.calendar.set(key, {
      ...state.world.calendar.get(key),
      perfectCompletionBonus: 500,
    });
    const response = await callAs('mother', 'GET', path('2027-01'));
    expect(bodyOf<AssignmentView>(response)).toEqual({
      month: '2027-01',
      rules: [],
      exists: true,
      perfectCompletionBonuses: {},
    });
  });

  it('割り当て行を変更せずに完全達成ボーナスだけを保存・解除できる', async () => {
    seedToday(state, NOON.jan13);
    const url = path('2027-01');
    const taro = CHILDREN.taro.userId;
    const hanako = CHILDREN.hanako.userId;
    const cases = [
      { input: { [taro]: 500, [hanako]: 750 }, expected: { [taro]: 500, [hanako]: 750 } },
      { input: { [taro]: 0, [hanako]: 750 }, expected: { [hanako]: 750 } },
      { input: {}, expected: {} },
    ];
    for (const { input, expected } of cases) {
      const saved = await callAs('mother', 'PUT', url, {
        rules: [],
        perfectCompletionBonuses: input,
      });
      expect(saved.statusCode).toBe(200);
      const response = await callAs('taro', 'GET', url);
      expect(bodyOf<AssignmentView>(response)).toEqual({
        month: '2027-01',
        rules: [],
        exists: true,
        perfectCompletionBonuses: expected,
      });
    }
    const stored = state.world.calendar.get(calendarKey(assignmentSk('2027-01')));
    expect(stored).toBeDefined();
    expect(stored).not.toHaveProperty('perfectCompletionBonuses');
  });

  it.each([-1, 1.5, PERFECT_COMPLETION_BONUS_MAX + 1, '500'])(
    '完全達成ボーナス %s は保存できない',
    async (perfectCompletionBonus) => {
      seedToday(state, NOON.jan13);
      const response = await callAs('mother', 'PUT', path('2027-01'), {
        rules: [],
        perfectCompletionBonuses: { [CHILDREN.taro.userId]: perfectCompletionBonus },
      });
      expect(response.statusCode).toBe(422);
      expect(errorOf(response).reason).toBe('INVALID_ASSIGNMENT');
    },
  );

  it.each([
    ['not-a-uuid', 500, 422, 'INVALID_ASSIGNMENT'],
    [FAKE_OTHER_FAMILY_ID, 500, 404, 'NOT_FOUND'],
    [FAKE_ADMIN_USER_ID, 0, 404, 'NOT_FOUND'],
  ] as const)('ボーナスだけでも子供 ID %s を検証する', async (id, amount, status, reason) => {
    seedToday(state, NOON.jan13);
    state.world.users.set(FAKE_ADMIN_USER_ID, {
      ...state.world.users.get(PEOPLE.mother.userId),
      userId: FAKE_ADMIN_USER_ID,
    });
    const response = await callAs('mother', 'PUT', path('2027-01'), {
      rules: [],
      perfectCompletionBonuses: { [id]: amount },
    });
    expect(response.statusCode).toBe(status);
    expect(errorOf(response).reason).toBe(reason);
  });

  it('ほかの家族の割り当ては読めず、月の形が違えば 422 INVALID_MONTH', async () => {
    seedAssignment(
      state.world.calendar,
      '2027-01',
      [rule('dishes', 'taro', [MONDAY])],
      FAKE_OTHER_FAMILY_ID,
    );
    expect(state.world.calendar.get(calendarKey(assignmentSk('2027-01')))).toBeUndefined();
    const other = await callAs('mother', 'GET', path('2027-01'));
    expect(bodyOf<AssignmentView>(other).exists).toBe(false);
    const invalid = await callAs('mother', 'GET', path('2027-13'));
    expect(invalid.statusCode).toBe(422);
    expect(errorOf(invalid).reason).toBe('INVALID_MONTH');
  });
});
