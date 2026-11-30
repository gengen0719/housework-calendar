import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ChoreType } from '@housework/shared';
import { afterEach, expect, it, vi } from 'vitest';
import * as api from '../../src/api/client';
import { ChoreTypesPage } from '../../src/pages/ChoreTypesPage';

vi.mock('../../src/api/client');

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it('臨時のお手伝いを上に移動し、保存した順で一覧を表示する', async () => {
  const types: ChoreType[] = ['皿洗い', '洗濯'].map((name) => ({
    choreTypeId: name,
    purpose: 'adhoc',
    name,
    unitPrice: 100,
    active: true,
    createdAt: '',
    updatedAt: '',
  }));
  vi.mocked(api.listChoreTypes)
    .mockResolvedValueOnce(types)
    .mockResolvedValueOnce([...types].reverse());
  vi.mocked(api.saveChoreTypeOrder).mockResolvedValue(undefined);
  render(
    <ChoreTypesPage
      purpose="adhoc"
      role="admin"
      authorized={(request) => request('token')}
      onBack={() => {}}
    />,
  );

  expect(await screen.findByRole('button', { name: '「皿洗い」を上へ移動' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: '「洗濯」を上へ移動' }));

  await waitFor(() =>
    expect(screen.getAllByTestId('chore-type-name').map((item) => item.textContent)).toEqual([
      '洗濯',
      '皿洗い',
    ]),
  );
  expect(api.saveChoreTypeOrder).toHaveBeenCalledWith('token', {
    purpose: 'adhoc',
    active: true,
    choreTypeIds: ['洗濯', '皿洗い'],
  });
});
