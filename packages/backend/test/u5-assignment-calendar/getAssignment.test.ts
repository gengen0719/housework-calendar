import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PERFECT_COMPLETION_BONUS_MAX, type AssignmentView } from '@housework/shared';
import { bodyOf } from '../u2-invitation/helpers/seed';
import { CHILDREN, CHORES, seedAssignment, seedHousehold } from './helpers/seed';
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
import { FAKE_OTHER_FAMILY_ID } from '../fixtures/fakeSecrets';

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
      perfectCompletionBonus: 0,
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
      perfectCompletionBonus: 0,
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

  it('行が 0 行の割り当ては exists が true', async () => {
    seedAssignment(state.world.calendar, '2027-01', []);
    const response = await callAs('mother', 'GET', path('2027-01'));
    expect(bodyOf<AssignmentView>(response)).toEqual({
      month: '2027-01',
      rules: [],
      exists: true,
      perfectCompletionBonus: 0,
    });
  });

  it('割り当て行を変更せずに完全達成ボーナスだけを保存・解除できる', async () => {
    seedToday(state, NOON.jan13);
    const url = path('2027-01');
    for (const perfectCompletionBonus of [500, 750, 0]) {
      const saved = await callAs('mother', 'PUT', url, { rules: [], perfectCompletionBonus });
      expect(saved.statusCode).toBe(200);
      const response = await callAs('taro', 'GET', url);
      expect(bodyOf<AssignmentView>(response)).toEqual({
        month: '2027-01',
        rules: [],
        exists: true,
        perfectCompletionBonus,
      });
    }
  });

  it.each([-1, 1.5, PERFECT_COMPLETION_BONUS_MAX + 1, '500'])(
    '完全達成ボーナス %s は保存できない',
    async (perfectCompletionBonus) => {
      seedToday(state, NOON.jan13);
      const response = await callAs('mother', 'PUT', path('2027-01'), {
        rules: [],
        perfectCompletionBonus,
      });
      expect(response.statusCode).toBe(422);
      expect(errorOf(response).reason).toBe('INVALID_ASSIGNMENT');
    },
  );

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
