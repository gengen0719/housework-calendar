import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TodayRecordableList } from '@housework/shared';
import { App } from '../../src/App';
import { consumeCompletionAction } from '../../src/liff/completionLink';
import {
  FAKE_DUTY_ID_1,
  FAKE_DUTY_ID_2,
  FAKE_INVITE_TOKEN,
  FAKE_SESSION_TOKEN,
} from '../fixtures/fakeSecrets';
import {
  DISHES_ID,
  GARBAGE_ID,
  fake,
  installFakeApi,
  resetFake,
  setCalendar,
  TARO,
} from '../u5-assignment-calendar/helpers/fakeCalendarApi';

vi.mock('@line/liff', () => ({
  default: { init: async () => undefined, isInClient: () => true, getIDToken: () => 'test' },
}));

const dishes = { dutyId: FAKE_DUTY_ID_1, choreTypeId: DISHES_ID, choreName: '皿洗い', version: 3 };
const garbage = {
  dutyId: FAKE_DUTY_ID_2,
  choreTypeId: GARBAGE_ID,
  choreName: 'ごみ出し',
  version: 4,
};
const path = '/v1/duties/today';
const settingsPath = '/v1/family/nfc-settings';
const cutoffLabel = 'NFCタグの締め時刻';
const url = 'https://liff.line.me/test-liff-id?action=complete';
let list: TodayRecordableList;
let writeFailure: number | undefined;
const post = vi.fn();
const read = vi.fn();

beforeEach(() => {
  resetFake();
  fake.role = 'child';
  setCalendar('2026-11');
  installFakeApi();
  vi.stubEnv('VITE_LIFF_ID', 'test-liff-id');
  list = { selectable: [dishes], notSelectable: [] };
  writeFailure = undefined;
  post.mockClear();
  read.mockClear();
  const fallback = window.fetch;
  vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
    if (input === path) {
      read();
      return Response.json(list);
    }
    if (input.startsWith(path + '/')) {
      post(input, init);
      if (writeFailure)
        return Response.json({ error: { reason: 'DUTY_CHANGED' } }, { status: writeFailure });
      const item = list.selectable.find((choice) => input === `${path}/${choice.dutyId}/record`);
      if (!item) return new Response(null, { status: 404 });
      return Response.json({
        ...item,
        status: 'done',
        date: list.date ?? fake.today,
        recordedAt: '2026-11-15T07:42:00.000Z',
        childUserId: TARO.userId,
        unitPrice: 100,
      });
    }
    return fallback(input, init);
  });
  window.history.replaceState(null, '', '/?action=complete&x=1#top');
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  window.history.replaceState(null, '', '/');
});

it('担当が1件なら自動で1回記録し、名前、時刻、金額を表示したままにする', async () => {
  render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
  await screen.findByText('お手伝い完了！');
  expect(screen.getByText('皿洗い')).toBeVisible();
  expect(screen.getByText(/16:42/)).toBeVisible();
  expect(screen.getByText('＋100円')).toBeVisible();
  expect(window.location.search + window.location.hash).toBe('?x=1#top');
  expect(post).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledWith(
    `${path}/${dishes.dutyId}/record`,
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ version: 3 }),
      headers: expect.objectContaining({ Authorization: `Bearer ${FAKE_SESSION_TOKEN}` }),
    }),
  );
  fireEvent.click(screen.getByText('カレンダーを見る'));
  await screen.findByTestId('calendar-grid');
  expect(post).toHaveBeenCalledTimes(1);
});

it('複数なら選んだ担当だけを1タップで記録する', async () => {
  list.selectable.push(garbage);
  render(<App />);
  const button = await screen.findByText('ごみ出しを完了');
  expect(screen.getByText('皿洗いを完了')).toBeVisible();
  expect(post).not.toHaveBeenCalled();
  fireEvent.click(button);
  await screen.findByText('お手伝い完了！');
  expect(screen.getByText('ごみ出し')).toBeVisible();
  expect(post).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledWith(
    `${path}/${garbage.dutyId}/record`,
    expect.objectContaining({ body: JSON.stringify({ version: 4 }) }),
  );
});

it('通常と臨時で同じ名前でも選び分けられる', async () => {
  list.selectable.push({ ...garbage, choreName: dishes.choreName, adhoc: true });
  render(<App />);
  await screen.findByText('皿洗い（臨時）を完了');
  expect(screen.getByText('皿洗いを完了')).toBeVisible();
  expect(post).not.toHaveBeenCalled();
});

it.each(['done', 'skipped'] as const)(
  '残り1件でもほかに %s があれば自動記録しない',
  async (status) => {
    list.notSelectable.push({ status, choreName: 'ごみ出し' });
    render(<App />);
    await screen.findByText('皿洗いを完了');
    expect(screen.getByText(/ごみ出し/)).toBeVisible();
    expect(post).not.toHaveBeenCalled();
  },
);

it('読み取り直したときは記録済みの時刻を表示し、再度記録しない', async () => {
  list = {
    selectable: [],
    notSelectable: [{ status: 'done', choreName: '皿洗い', recordedTime: '16:42' }],
  };
  render(<App />);
  await screen.findByText(/完了済み 16:42/);
  expect(post).not.toHaveBeenCalled();
});

it('担当のない日は案内だけを表示する', async () => {
  list.selectable = [];
  render(<App />);
  await screen.findByText('今日は担当のお手伝いがありません');
  expect(post).not.toHaveBeenCalled();
});

it.each([
  ['2026-11-14', '前日（11月14日(土)）のお手伝い', '11月14日(土)は担当のお手伝いがありません'],
  ['2026-11-15', '今日のお手伝い', '今日は担当のお手伝いがありません'],
])('対象日が %s の場合は見出しと担当なしの案内を出す', async (date, heading, empty) => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-14T20:00:00Z'));
  list = { date, selectable: [], notSelectable: [] };
  render(<App />);
  await screen.findByText(empty);
  expect(screen.getByRole('heading', { level: 1, name: heading })).toBeVisible();
  expect(post).not.toHaveBeenCalled();
});

it('前日分を自動で記録した後も前日の日付を見出しに表示する', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-14T20:00:00Z'));
  list.date = '2026-11-14';
  render(<App />);
  await screen.findByText('お手伝い完了！');
  expect(
    screen.getByRole('heading', { level: 1, name: '前日（11月14日(土)）のお手伝い' }),
  ).toBeVisible();
});

it.each([409, 500])('記録失敗（%s）の後の再確認は勝手に書き込まない', async (status) => {
  writeFailure = status;
  render(<App />);
  await screen.findByRole('alert');
  expect(screen.queryByText('お手伝い完了！')).toBeNull();
  fireEvent.click(screen.getByText('今日の記録を確認する'));
  await screen.findByText('皿洗いを完了');
  expect(post).toHaveBeenCalledTimes(1);
});

it('招待や重複した指示では実行せず、再読み込みにも残さない', () => {
  for (const query of [`invitation=${FAKE_INVITE_TOKEN}`, 'action=complete']) {
    window.history.replaceState(null, '', `/?action=complete&${query}`);
    expect(consumeCompletionAction()).toBe(false);
    expect(window.location.search).not.toContain('action=');
  }
});

async function openSettings() {
  render(<App />);
  await screen.findByTestId('calendar-grid');
  fireEvent.click(screen.getByTestId('family-menu-button'));
  fireEvent.click(screen.getByTestId('open-settings-button'));
  await screen.findByTestId('member-list');
}

it('管理者は記録せず設定から共通URLをコピーでき、拒否されたら手動コピーを案内する', async () => {
  fake.role = 'admin';
  const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error());
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
  await openSettings();
  expect(read).not.toHaveBeenCalled();
  expect(post).not.toHaveBeenCalled();
  expect(screen.getByText(url)).toBeVisible();
  const copy = screen.getByText('NFCタグ用のURLをコピー');
  fireEvent.click(copy);
  await screen.findByText('NFCタグ用のURLをコピーしました');
  expect(writeText).toHaveBeenCalledWith(url);
  fireEvent.click(copy);
  await screen.findByText(/URLを長押し/);
  expect(screen.getByText(url)).toBeVisible();
});

it('子供の設定には共通URLを表示しない。通常起動はカレンダーを開く', async () => {
  window.history.replaceState(null, '', '/');
  await openSettings();
  expect(screen.queryByText(url)).toBeNull();
  expect(screen.queryByText('NFCタグ用のURLをコピー')).toBeNull();
  expect(screen.queryByRole('combobox', { name: cutoffLabel })).not.toBeInTheDocument();
  expect(fake.calls.some((call) => call.path === settingsPath)).toBe(false);
  expect(read).not.toHaveBeenCalled();
});

it('管理者は既定の7時を確認し、家族の締め時刻を変更できる', async () => {
  fake.role = 'admin';
  await openSettings();
  const selector = await screen.findByRole('combobox', { name: cutoffLabel });
  expect(selector).toHaveValue('7');
  const options = within(selector).getAllByRole('option');
  expect(options).toHaveLength(24);
  expect(options[0]).toHaveTextContent('0時');
  expect(options[23]).toHaveTextContent('23時');
  fireEvent.change(selector, { target: { value: '10' } });
  await waitFor(() => expect(selector).toHaveValue('10'));
  expect(fake.calls.filter((call) => call.path === settingsPath && call.method === 'PUT')).toEqual([
    expect.objectContaining({ body: { dayCutoffHour: 10 } }),
  ]);
});

it('読み込みに失敗したら再試行でき、保存に失敗したら保存済みの時刻を表示する', async () => {
  fake.role = 'admin';
  const fallback = window.fetch;
  let failRead = true;
  vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
    if (input === settingsPath && (failRead || init.method === 'PUT')) {
      failRead = false;
      return new Response(null, { status: 500 });
    }
    return fallback(input, init);
  });
  await openSettings();
  const loadError = await screen.findByText('NFCタグの締め時刻を読み込めませんでした。');
  fireEvent.click(within(loadError).getByRole('button', { name: '読み込み直す' }));
  const selector = await screen.findByRole('combobox', { name: cutoffLabel });
  fireEvent.change(selector, { target: { value: '10' } });
  await screen.findByText('NFCタグの締め時刻を保存できませんでした。');
  await waitFor(() => {
    expect(selector).toBeEnabled();
    expect(selector).toHaveValue('7');
  });
});
