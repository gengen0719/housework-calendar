import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FAKE_U6_DUTY_ID_A, FAKE_U6_DUTY_ID_B } from '../fixtures/fakeSecrets';
import { resetNow, setNow, setupWorld } from '../u1-skeleton-family/helpers/world';
import { callAs } from '../u5-assignment-calendar/helpers/seed';
import {
  childId,
  choreId,
  seedDuty,
  seedHouseholdWithPrices,
  seedMonthState,
  storedDuty,
} from './helpers/seed';

const today = '2027-01-07';
const path = '/v1/duties/today';
const recordPath = `${path}/${FAKE_U6_DUTY_ID_A}/record`;
let world: ReturnType<typeof setupWorld>;

beforeEach(() => {
  world = setupWorld();
  process.env.ENTRY = 'api';
  setNow('2027-01-06T15:01:00.000Z');
  seedHouseholdWithPrices(world);
  seedDuty(world.calendar, {
    dutyId: FAKE_U6_DUTY_ID_A,
    date: today,
    choreTypeId: choreId('dishes'),
    childUserId: childId('taro'),
    version: 3,
  });
});
afterEach(() => {
  resetNow();
  vi.restoreAllMocks();
});

it('日本時間の当日、本人の担当だけを返し、再送しても記録と単価は一度分', async () => {
  seedDuty(world.calendar, {
    dutyId: FAKE_U6_DUTY_ID_B,
    date: today,
    choreTypeId: choreId('laundry'),
    childUserId: childId('hanako'),
  });
  const list = await callAs('taro', 'GET', path);
  expect(list.statusCode).toBe(200);
  expect(list.headers?.['cache-control']).toBe('no-store');
  expect(JSON.parse(list.body!)).toEqual({
    selectable: [
      {
        dutyId: FAKE_U6_DUTY_ID_A,
        choreTypeId: choreId('dishes'),
        choreName: '皿洗い',
        version: 3,
      },
    ],
    notSelectable: [],
  });
  const record = () => callAs('taro', 'POST', recordPath, { version: 3 });
  const first = await record();
  expect(first.statusCode).toBe(200);
  expect(JSON.parse(first.body!)).toMatchObject({
    status: 'done',
    version: 4,
    unitPrice: 100,
    recordedBy: childId('taro'),
  });
  expect((await record()).body).toEqual(first.body);
  const after = await callAs('taro', 'GET', path);
  expect(JSON.parse(after.body!)).toEqual({
    selectable: [],
    notSelectable: [{ choreName: '皿洗い', status: 'done', recordedTime: '00:01' }],
  });
});

it('管理者・他人の担当・古いバージョンは記録しない', async () => {
  expect((await callAs('mother', 'GET', path)).statusCode).toBe(403);
  for (const actor of ['mother', 'hanako'] as const) {
    expect((await callAs(actor, 'POST', recordPath, { version: 3 })).statusCode).toBe(403);
  }
  expect((await callAs('taro', 'POST', recordPath, { version: 2 })).statusCode).toBe(409);
  expect(storedDuty(world.calendar, today, choreId('dishes'))?.status).toBe('todo');
});

it('タグを開いたあとに日付が変わると前日の担当は記録しない', async () => {
  setNow('2027-01-07T15:00:00.000Z');
  const result = await callAs('taro', 'POST', recordPath, { version: 3 });
  expect(result.statusCode).toBe(409);
  expect(JSON.parse(result.body!).error.reason).toBe('DUTY_CHANGED');
  expect(storedDuty(world.calendar, today, choreId('dishes'))?.status).toBe('todo');
});

it('確定した月は一覧も記録も拒否する', async () => {
  seedMonthState(world.calendar, '2027-01', true);
  const list = await callAs('taro', 'GET', path);
  expect(list.statusCode).toBe(409);
  expect(JSON.parse(list.body!).error.reason).toBe('MONTH_CONFIRMED');
  expect((await callAs('taro', 'POST', recordPath, { version: 3 })).statusCode).toBe(409);
});
