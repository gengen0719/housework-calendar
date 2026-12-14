import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { SetupPage } from '../src/pages/SetupPage';
import { ChoreTypesPage } from '../src/pages/ChoreTypesPage';
import { CalendarPage } from '../src/pages/CalendarPage';
import { authorized } from './u9-allowance/helpers/view';
import {
  installFakeApi,
  resetFake,
  setCalendar,
} from './u5-assignment-calendar/helpers/fakeCalendarApi';

vi.mock('@line/liff', () => ({
  default: { init: async () => undefined, isInClient: () => true, getIDToken: () => 'test' },
}));

beforeEach(() => {
  resetFake();
  installFakeApi();
  setCalendar('2026-11');
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('家族作成と招待待ちのどちらからも入力を失わずに選択画面に戻れる', () => {
  const create = vi.fn();
  render(<SetupPage onCreateFamily={create} />);
  fireEvent.click(screen.getByText('家族を作る'));
  fireEvent.change(screen.getByLabelText('家族の名前'), { target: { value: '山田家' } });
  fireEvent.click(screen.getByText('戻る'));
  fireEvent.click(screen.getByText('招待を待つ'));
  fireEvent.click(screen.getByText('戻る'));
  fireEvent.click(screen.getByText('家族を作る'));
  expect(screen.getByLabelText('家族の名前')).toHaveValue('山田家');
  expect(create).not.toHaveBeenCalled();
});

it('月末の詳細をダイアログで開いて閉じると同じ日付にフォーカスが戻る', async () => {
  render(<CalendarPage familyName="家族" authorized={authorized} role="admin" />);
  const rows = await screen.findAllByTestId('day-row');
  const last = within(rows[rows.length - 1]!).getByRole('button');
  last.focus();
  fireEvent.click(last);
  const detail = screen.getByRole('dialog', { name: /11月30日/ });
  fireEvent.click(within(detail).getByRole('button', { name: '日の詳細を閉じる' }));
  expect(last).toHaveFocus();
});

it('別の月から設定を開いて戻っても、今月には切り替わらない', async () => {
  render(<App />);
  await screen.findByTestId('calendar-grid');
  fireEvent.click(screen.getByTestId('prev-month-button'));
  await screen.findByText('2026年10月');
  fireEvent.click(screen.getByTestId('family-menu-button'));
  fireEvent.click(screen.getByTestId('open-settings-button'));
  fireEvent.click(screen.getByTestId('back-button'));
  await screen.findByTestId('calendar-grid');
  expect(screen.getByTestId('calendar-month')).toHaveTextContent('2026年10月');
});

it('割り当ての入力中は月の切り替えや確定を表示しない', async () => {
  setCalendar('2026-11', { hasAssignment: false });
  render(<CalendarPage familyName="家族" authorized={authorized} role="admin" />);
  fireEvent.click(await screen.findByTestId('enter-assignment-button'));
  await screen.findByTestId('assignment-page');
  expect(screen.queryByTestId('next-month-button')).toBeNull();
  expect(screen.queryByTestId('month-confirm-button')).toBeNull();
  fireEvent.click(screen.getByTestId('assignment-cancel-button'));
  expect(screen.getByTestId('next-month-button')).toBeEnabled();
});

it('種類の変更と削除は対象を確認できるダイアログで行う', async () => {
  render(<ChoreTypesPage role="admin" authorized={authorized} onBack={vi.fn()} />);
  const [first] = await screen.findAllByTestId('chore-type-row');
  fireEvent.click(within(first!).getByTestId('edit-button'));
  const edit = screen.getByRole('dialog', { name: '種類を変える' });
  expect(within(edit).getByLabelText('名前')).toHaveValue('皿洗い');
  fireEvent.click(within(edit).getByText('やめる'));
  fireEvent.click(within(first!).getByTestId('delete-button'));
  const confirm = screen.getByRole('alertdialog', { name: '皿洗い' });
  expect(within(confirm).getByText('やめる')).toHaveFocus();
});
