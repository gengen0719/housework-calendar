import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { changeDutyChild } from '../../src/services/calendarService';
import { getAllowanceMonthView, getAllowances } from '../../src/services/allowanceService';
import { acceptSwap, offerSwap, withdrawSwap } from '../../src/services/swapService';
import { CALENDAR_TABLE } from '../u1-skeleton-family/helpers/fakeDynamo';
import { seedAssignment } from '../u5-assignment-calendar/helpers/seed';
import { calendarKey, dutySk } from './helpers/seed';
import {
  CHILDREN,
  CHORES,
  ctxAdmin,
  ctxChild,
  MONTH,
  setupAllowanceWorld,
  type AllowanceWorld,
  type ChildKey,
} from './helpers/allowanceWorld';

const options = { now: new Date('2027-01-01T05:00:00Z') };
async function offer(child: ChildKey, dutyId: string) {
  const result = await offerSwap(ctxChild(child), dutyId, options);
  if (!result.ok) throw new Error(result.reason);
  return result.offerId;
}

async function read() {
  const view = await getAllowanceMonthView(ctxChild(), MONTH, { today: '2027-01-31' });
  return view.allowances;
}

describe('お小遣い画面のお手伝い達成度', () => {
  let w: AllowanceWorld;
  beforeEach(() => {
    w = setupAllowanceWorld();
  });
  afterEach(() => {
    w.world.mock.reset();
    vi.restoreAllMocks();
  });

  it('前月の割り当てにかかわらず、済・×・未・代わってもらった回数を本人ごとに数える', async () => {
    seedAssignment(w.world.calendar, MONTH, []);
    w.done({ date: '2027-01-01', price: 0 });
    w.done({ date: '2027-01-02', price: 120 });
    w.other('skipped', { date: '2027-01-03' });
    w.other('todo', { date: '2027-01-04' });
    w.done({ date: '2026-12-31' });
    const id = w.other('todo', { date: '2027-01-05' });
    const offerId = await offer('taro', id);
    expect((await acceptSwap(ctxChild('hanako'), id, offerId, options)).ok).toBe(true);
    const [taro, hanako, jiro] = await read();
    expect(taro?.progress).toEqual({ done: 2, skipped: 1, todo: 1, swappedOut: 1 });
    expect(taro?.total).toBe(120);
    expect(hanako?.progress).toEqual({ done: 0, skipped: 0, todo: 1, swappedOut: 0 });
    expect(jiro?.progress).toEqual({ done: 0, skipped: 0, todo: 0, swappedOut: 0 });
  });

  it('再募集と取り下げで成立済みの交代が消えず、次の交代も成立時だけ加える', async () => {
    const id = w.other('todo', { date: '2027-01-05' });
    const first = await offer('taro', id);
    expect((await read())[0]?.progress.swappedOut).toBe(0);
    expect((await acceptSwap(ctxChild('hanako'), id, first, options)).ok).toBe(true);
    const withdrawn = await offer('hanako', id);
    expect((await withdrawSwap(ctxChild('hanako'), id, withdrawn, options)).ok).toBe(true);
    const after = await read();
    expect(after[0]?.progress.swappedOut).toBe(1);
    expect(after[1]?.progress.swappedOut).toBe(0);
    const second = await offer('hanako', id);
    expect((await acceptSwap(ctxChild('jiro'), id, second, options)).ok).toBe(true);
    const calendar = w.world.calendar;
    const slot = calendarKey(dutySk(MONTH, '2027-01-05', CHORES.dishes.choreTypeId));
    calendar.set(slot, { ...calendar.get(slot), status: 'done', unitPrice: 100 });
    const rows = await read();
    expect(rows.map((r) => r.progress.swappedOut)).toEqual([1, 1, 0]);
    expect(rows.map((r) => r.progress.done)).toEqual([0, 0, 1]);
    expect(rows.map((r) => r.total)).toEqual([0, 0, 100]);
  });

  it('臨時も状態で数え、済の取り消しで未記録に戻る', async () => {
    const date = '2027-01-04';
    w.done({ date });
    const slot = calendarKey(dutySk(MONTH, date, CHORES.dishes.choreTypeId));
    const calendar = w.world.calendar;
    calendar.set(slot, { ...calendar.get(slot), adhoc: true, origin: 'manual' });
    expect((await read())[0]?.progress.done).toBe(1);
    calendar.set(slot, { ...calendar.get(slot), status: 'todo' });
    expect((await read())[0]?.progress).toEqual({ done: 0, skipped: 0, todo: 1, swappedOut: 0 });
  });

  it.each([false, true])(
    '手動変更・再募集を経ても成立済みの交代だけを維持する（旧担当 %s）',
    async (legacy) => {
      const date = '2027-01-05';
      const id = w.other('todo', { date });
      const first = await offer('taro', id);
      expect((await acceptSwap(ctxChild('hanako'), id, first, options)).ok).toBe(true);
      const calendar = w.world.calendar;
      const slot = calendarKey(dutySk(MONTH, date, CHORES.dishes.choreTypeId));
      if (legacy) {
        const old = { ...calendar.get(slot) };
        delete old.swappedOutUserIds;
        calendar.set(slot, old);
      }
      expect((await changeDutyChild(ctxAdmin(), id, CHILDREN.jiro.userId, options)).ok).toBe(true);
      expect((await read()).map((r) => r.progress.swappedOut)).toEqual([1, 0, 0]);
      const next = await offer('jiro', id);
      expect((await read()).map((r) => r.progress.swappedOut)).toEqual([1, 0, 0]);
      expect((await acceptSwap(ctxChild('hanako'), id, next, options)).ok).toBe(true);
      expect((await read()).map((r) => r.progress.swappedOut)).toEqual([1, 0, 1]);
    },
  );

  it('交代の読み取り失敗で誤った達成率を返さず、通知用の金額計算は交代を読まない', async () => {
    const date = '2027-01-05';
    w.other('todo', { date });
    const slot = calendarKey(dutySk(MONTH, date, CHORES.dishes.choreTypeId));
    w.world.calendar.set(slot, { ...w.world.calendar.get(slot), origin: 'swap' });
    w.world.hooks.failRead(CALENDAR_TABLE, 'Get');
    expect((await getAllowances(ctxChild(), MONTH))[0]?.childUserId).toBe(CHILDREN.taro.userId);
    await expect(read()).rejects.toThrow();
  });
});
