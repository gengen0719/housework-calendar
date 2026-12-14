import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getAllowanceMonthView } from '../../src/services/allowanceService';
import { saveAssignment } from '../../src/services/calendarService';
import { assignmentSk, seedAssignment } from '../u5-assignment-calendar/helpers/seed';
import { calendarKey, dutySk } from './helpers/seed';
import {
  CHILDREN,
  CHORES,
  ctxAdmin,
  ctxChild,
  MONTH,
  setupAllowanceWorld,
  type AllowanceWorld,
} from './helpers/allowanceWorld';

const dishes = (weekdays: number[]) => ({
  childUserId: CHILDREN.taro.userId,
  choreTypeId: CHORES.dishes.choreTypeId,
  weekdays,
});
async function save(today: string, weekdays: number[]) {
  const result = await saveAssignment(ctxAdmin(), MONTH, [dishes(weekdays)], undefined, today, {
    now: new Date(`${today}T05:00:00Z`),
  });
  expect(result.ok).toBe(true);
}

async function read() {
  const view = await getAllowanceMonthView(ctxChild(), MONTH, { today: '2027-01-31' });
  return view.allowances;
}

describe('お小遣い画面の予定達成度', () => {
  let w: AllowanceWorld;
  beforeEach(() => {
    w = setupAllowanceWorld();
  });
  afterEach(() => {
    w.world.mock.reset();
    vi.restoreAllMocks();
  });

  it('前月の最終予定を維持し、月中の削除や追加、別の子の済では達成にしない', async () => {
    await save('2026-12-20', [1]);
    await save('2026-12-31', [5]); // 1月の金曜は1・8・15・22・29日
    await save('2027-01-09', [1]);
    w.done({ date: '2027-01-01', price: 0 });
    w.done({ date: '2027-01-08', child: 'hanako' });
    w.done({ date: '2027-01-11' });
    w.done({ date: '2027-01-15', chore: 'laundry' });
    const [taro, hanako] = await read();
    expect(taro?.progress).toEqual({ basis: 'initial', planned: 5, completed: 1 });
    expect(taro?.total).toBe(250);
    expect(hanako?.progress).toEqual({ basis: 'initial', planned: 0, completed: 0 });
    expect(hanako?.total).toBe(100);
  });

  it('月の途中に初めて作った予定はその日から数え、済を取り消すと達成度も戻る', async () => {
    await save('2027-01-18', [1]);
    w.done({ date: '2027-01-18' });
    w.done({ date: '2027-01-25', price: 120 });
    expect((await read())[0]?.progress).toEqual({ basis: 'initial', planned: 2, completed: 2 });
    w.other('todo', { date: '2027-01-25' });
    expect((await read())[0]?.progress.completed).toBe(1);
  });

  it('導入前でも前月中に保存した割り当ては、変更後も当初の予定で数える', async () => {
    seedAssignment(w.world.calendar, MONTH, [dishes([5])]);
    await save('2027-01-13', [1]);
    expect((await read())[0]?.progress).toEqual({ basis: 'initial', planned: 5, completed: 0 });
  });

  it('当初の割り当てが分からない月は未・×を含む通常の担当が分母で、臨時は金額だけに含める', async () => {
    const calendar = w.world.calendar;
    seedAssignment(calendar, MONTH, [dishes([1])]);
    const assignment = calendarKey(assignmentSk(MONTH));
    calendar.set(assignment, { ...calendar.get(assignment), updatedAt: '2026-12-31T15:00:00Z' });
    w.done({ date: '2027-01-04' });
    w.other('todo', { date: '2027-01-11' });
    w.other('skipped', { date: '2027-01-18' });
    w.done({ date: '2027-01-05', chore: 'laundry' });
    const extra = calendarKey(dutySk(MONTH, '2027-01-05', CHORES.laundry.choreTypeId));
    calendar.set(extra, { ...calendar.get(extra), adhoc: true });
    const [taro] = await read();
    expect(taro?.progress).toEqual({ basis: 'calendar', planned: 3, completed: 1 });
    expect(taro?.total).toBe(250);
  });
});
