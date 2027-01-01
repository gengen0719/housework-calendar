import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COPY_LAST_MONTH_NONE, PERFECT_COMPLETION_BONUS_MAX } from '@housework/shared';
import { AssignmentPage } from '../../src/pages/AssignmentPage';
import type { Authorized } from '../../src/hooks/useSession';
import { FAKE_SESSION_TOKEN } from '../fixtures/fakeSecrets';
import { callsTo, fake, installFakeApi, makeCalendar, resetFake } from './helpers/fakeCalendarApi';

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
  return screen.findByTestId('perfect-completion-bonus-input');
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
    fake.assignments[month] = { month, exists: true, rules: [], perfectCompletionBonus: 200 };
    fake.assignments['2026-10'] = {
      month: '2026-10',
      exists: true,
      rules: [],
      perfectCompletionBonus: 500,
    };
    const input = await show();
    expect(input).toHaveAccessibleName('完全達成ボーナス（円）');
    expect(input).toHaveAttribute('inputmode', 'numeric');
    expect(input).toHaveValue('200');
    fireEvent.click(screen.getByTestId('copy-last-month-button'));
    await waitFor(() => expect(input).toHaveValue('500'));
    expect(screen.queryByText(COPY_LAST_MONTH_NONE)).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('save-assignment-button'));
    await waitFor(() => {
      expect(callsTo('PUT', path)[0]?.body).toEqual({ rules: [], perfectCompletionBonus: 500 });
      expect(input).toBeEnabled();
    });
  });

  it('入力が空なら 0 円を送る', async () => {
    const input = await show();
    expect(input).toHaveValue('');
    fireEvent.click(screen.getByTestId('save-assignment-button'));
    await waitFor(() => {
      expect(callsTo('PUT', path)[0]?.body).toEqual({ rules: [], perfectCompletionBonus: 0 });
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
      expect(screen.getByText(/0 円以上の整数/)).toBeVisible();
      expect(callsTo('PUT', path)).toHaveLength(0);
    },
  );
});
