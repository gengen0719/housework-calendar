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
const yesterday = '2027-01-06';
const path = '/v1/duties/today';
const recordPath = `${path}/${FAKE_U6_DUTY_ID_A}/record`;
const settingsPath = '/v1/family/nfc-settings';
let world: ReturnType<typeof setupWorld>;

beforeEach(() => {
  world = setupWorld();
  process.env.ENTRY = 'api';
  setNow('2027-01-06T22:01:00.000Z');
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
    date: today,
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
    date: today,
    selectable: [],
    notSelectable: [{ choreName: '皿洗い', status: 'done', recordedTime: '07:01' }],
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

it('タグを開いたあとに締め時刻を迎えると前日の担当は記録しない', async () => {
  setNow('2027-01-07T22:00:00.000Z');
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

it.each([
  { cutoff: undefined, before: '2027-01-06T21:59:59.999Z', boundary: '2027-01-06T22:00:00.000Z' },
  { cutoff: 10, before: '2027-01-07T00:59:59.999Z', boundary: '2027-01-07T01:00:00.000Z' },
])(
  '締め時刻 $cutoff の前は前日、締め時刻からは当日を一覧と記録に使う',
  async ({ cutoff, before, boundary }) => {
    if (cutoff !== undefined) {
      expect(
        (await callAs('mother', 'PUT', settingsPath, { dayCutoffHour: cutoff })).statusCode,
      ).toBe(200);
    }
    seedDuty(world.calendar, {
      dutyId: FAKE_U6_DUTY_ID_B,
      date: yesterday,
      choreTypeId: choreId('laundry'),
      childUserId: childId('taro'),
      version: 0,
    });

    setNow(before);
    const beforeList = await callAs('taro', 'GET', path);
    expect(JSON.parse(beforeList.body!).date).toBe(yesterday);
    expect(JSON.parse(beforeList.body!).selectable).toEqual([
      expect.objectContaining({ dutyId: FAKE_U6_DUTY_ID_B }),
    ]);
    const wrongDay = await callAs('taro', 'POST', recordPath, { version: 3 });
    expect(wrongDay.statusCode).toBe(409);
    expect(JSON.parse(wrongDay.body!).error.reason).toBe('DUTY_CHANGED');
    const previous = await callAs('taro', 'POST', `${path}/${FAKE_U6_DUTY_ID_B}/record`, {
      version: 0,
    });
    expect(previous.statusCode).toBe(200);
    expect(JSON.parse(previous.body!)).toMatchObject({
      date: yesterday,
      recordedAt: before,
      status: 'done',
    });

    setNow(boundary);
    const currentList = await callAs('taro', 'GET', path);
    expect(JSON.parse(currentList.body!).date).toBe(today);
    expect(JSON.parse(currentList.body!).selectable).toEqual([
      expect.objectContaining({ dutyId: FAKE_U6_DUTY_ID_A }),
    ]);
    const current = await callAs('taro', 'POST', recordPath, { version: 3 });
    expect(current.statusCode).toBe(200);
    expect(JSON.parse(current.body!)).toMatchObject({ date: today, status: 'done' });
  },
);

it('前日に担当がなければ NFC の一覧は空でも、カレンダーから当日の担当を記録できる', async () => {
  setNow('2027-01-06T15:01:00.000Z');
  const list = await callAs('taro', 'GET', path);
  expect(list.statusCode).toBe(200);
  expect(JSON.parse(list.body!)).toEqual({ date: yesterday, selectable: [], notSelectable: [] });
  const result = await callAs('taro', 'POST', `/v1/duties/${FAKE_U6_DUTY_ID_A}/record`, {
    version: 3,
  });
  expect(result.statusCode).toBe(200);
  expect(JSON.parse(result.body!)).toMatchObject({ date: today, status: 'done' });
});

it.each([0, 23])('管理者は既定の7時を読み、%s時に変更して読み直せる', async (dayCutoffHour) => {
  const before = await callAs('mother', 'GET', settingsPath);
  expect(before.statusCode).toBe(200);
  expect(before.headers?.['cache-control']).toBe('no-store');
  expect(JSON.parse(before.body!)).toEqual({ dayCutoffHour: 7 });

  const saved = await callAs('mother', 'PUT', settingsPath, { dayCutoffHour });
  expect(saved.statusCode).toBe(200);
  expect(JSON.parse(saved.body!)).toEqual({ dayCutoffHour });
  const after = await callAs('mother', 'GET', settingsPath);
  expect(JSON.parse(after.body!)).toEqual({ dayCutoffHour });
});

it.each([
  {},
  { dayCutoffHour: -1 },
  { dayCutoffHour: 24 },
  { dayCutoffHour: 6.5 },
  { dayCutoffHour: '7' },
  { dayCutoffHour: 7, familyId: 'other' },
])('不正な設定 %j は保存しない', async (body) => {
  const result = await callAs('mother', 'PUT', settingsPath, body);
  expect(result.statusCode).toBe(422);
  expect(JSON.parse(result.body!).error.reason).toBe('INVALID_REQUEST');
  const after = await callAs('mother', 'GET', settingsPath);
  expect(JSON.parse(after.body!)).toEqual({ dayCutoffHour: 7 });
});

it('子供は NFC の締め時刻を読み書きできない', async () => {
  expect((await callAs('taro', 'GET', settingsPath)).statusCode).toBe(403);
  expect((await callAs('taro', 'PUT', settingsPath, { dayCutoffHour: 10 })).statusCode).toBe(403);
});
