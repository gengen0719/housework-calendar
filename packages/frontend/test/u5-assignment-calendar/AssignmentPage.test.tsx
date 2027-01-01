import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COPY_LAST_MONTH_NONE, PERFECT_COMPLETION_BONUS_MAX } from '@housework/shared';
import { AssignmentPage } from '../../src/pages/AssignmentPage';
import type { Authorized } from '../../src/hooks/useSession';
import { FAKE_SESSION_TOKEN } from '../fixtures/fakeSecrets';
import {
  callsTo,
  fake,
  HANAKO,
  installFakeApi,
  JIRO,
  makeCalendar,
  resetFake,
  TARO,
} from './helpers/fakeCalendarApi';

const month = '2026-11';
const path = `/v1/months/${month}/assignment`;
const authorized: Authorized = (call) => call(FAKE_SESSION_TOKEN);

function show() {
  render(
    <AssignmentPage
      month={month}
      calendar={makeCalendar(month)}
      authorized={authorized}
      onSaved={vi.fn()}
      onCancel={vi.fn()}
    />,
  );
  return screen.findByRole('textbox', { name: '太郎の完全達成ボーナス（円）' });
}

describe('月の完全達成ボーナスの入力', () => {
  beforeEach(() => {
    resetFake();
    installFakeApi();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('今月の額を表示し、割り当て行がない前月からもボーナスをコピーして保存できる', async () => {
    fake.assignments[month] = {
      month,
      exists: true,
      rules: [],
      perfectCompletionBonuses: { [TARO.userId]: 200, [JIRO.userId]: 900 },
    };
    fake.assignments['2026-10'] = {
      month: '2026-10',
      exists: true,
      rules: [],
      perfectCompletionBonuses: { [TARO.userId]: 500, [HANAKO.userId]: 300 },
    };
    const input = await show();
    const jiroInput = screen.getByRole('textbox', { name: '次郎の完全達成ボーナス（円）' });
    expect(input).toHaveAccessibleName('太郎の完全達成ボーナス（円）');
    expect(input).toHaveAttribute('inputmode', 'numeric');
    expect(input).toHaveValue('200');
    expect(jiroInput).toHaveValue('900');
    fireEvent.click(screen.getByTestId('copy-last-month-button'));
    await waitFor(() => expect(input).toHaveValue('500'));
    expect(jiroInput).toHaveValue('');
    expect(screen.queryByRole('textbox', { name: '花子の完全達成ボーナス（円）' })).toBeNull();
    expect(screen.queryByText(COPY_LAST_MONTH_NONE)).not.toBeInTheDocument();
    fireEvent.change(jiroInput, { target: { value: '750' } });
    fireEvent.click(screen.getByTestId('save-assignment-button'));
    await waitFor(() => {
      expect(callsTo('PUT', path)[0]?.body).toEqual({
        rules: [],
        perfectCompletionBonuses: { [TARO.userId]: 500, [JIRO.userId]: 750 },
      });
      expect(input).toBeEnabled();
    });
  });

  it('空欄と 0 円は未設定として送る', async () => {
    const input = await show();
    expect(input).toHaveValue('');
    fireEvent.change(screen.getByRole('textbox', { name: '次郎の完全達成ボーナス（円）' }), {
      target: { value: '0' },
    });
    fireEvent.click(screen.getByTestId('save-assignment-button'));
    await waitFor(() => {
      expect(callsTo('PUT', path)[0]?.body).toEqual({ rules: [], perfectCompletionBonuses: {} });
      expect(input).toBeEnabled();
    });
  });

  it.each(['-1', '1.5', String(PERFECT_COMPLETION_BONUS_MAX + 1)])(
    '無効な金額 %s は送信しない',
    async (value) => {
      const input = await show();
      fireEvent.change(input, { target: { value } });
      fireEvent.click(screen.getByTestId('save-assignment-button'));
      expect(input).toBeInvalid();
      expect(screen.getByRole('textbox', { name: '次郎の完全達成ボーナス（円）' })).toBeValid();
      expect(screen.getByText(/0 円以上の整数/)).toBeVisible();
      expect(callsTo('PUT', path)).toHaveLength(0);
    },
  );
});
