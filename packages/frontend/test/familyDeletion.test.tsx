import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, it, expect, vi } from 'vitest';
import { FamilyDeletion } from '../src/components/FamilyDeletion';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
function setup() {
  const onDeleted = vi.fn();
  render(
    <FamilyDeletion
      authorized={(call) => call('session')}
      familyId="A"
      familyName="田中家"
      onDeleted={onDeleted}
    />,
  );
  fireEvent.click(screen.getByText('家族の廃止'));
  fireEvent.click(screen.getByText('廃止の手続きに進む'));
  return onDeleted;
}
it('警告を示し、完全一致のみ削除を許可する。キャンセルで入力を破棄する', async () => {
  const send = vi.fn().mockResolvedValue(new Response('{"accepted":true}', { status: 202 }));
  vi.stubGlobal('fetch', send);
  const done = setup();
  expect(screen.getByRole('dialog')).toHaveAccessibleName('「田中家」を廃止しますか？');
  expect(screen.getByRole('alert')).toHaveTextContent('すべてのデータが削除されます。');
  expect(screen.getByRole('alert')).toHaveTextContent('この操作は元に戻せません。');
  const type = (value: string) =>
    fireEvent.change(screen.getByRole('textbox'), { target: { value } });
  const button = () => screen.getByRole('button', { name: '削除する' });
  expect(button()).toBeDisabled();
  type('確認しました ');
  expect(button()).toBeDisabled();
  type('確認しました');
  expect(button()).toBeEnabled();
  fireEvent.click(screen.getByText('キャンセル'));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  fireEvent.click(screen.getByText('廃止の手続きに進む'));
  expect(button()).toBeDisabled();
  type('確認しました');
  fireEvent.click(button());
  expect(screen.getByText('送信中…')).toBeDisabled();
  await waitFor(() => expect(done).toHaveBeenCalledOnce());
  expect(send).toHaveBeenCalledWith(
    '/v1/family',
    expect.objectContaining({
      method: 'DELETE',
      body: JSON.stringify({ familyId: 'A', confirmation: '確認しました' }),
    }),
  );
});
it('通信失敗時は成功表示にせず確認をやり直す', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error()));
  const done = setup();
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '確認しました' } });
  fireEvent.click(screen.getByText('削除する'));
  expect(await screen.findByText(/受付を確認できません/)).toBeInTheDocument();
  expect(screen.getByText('削除する')).toBeDisabled();
  expect(done).not.toHaveBeenCalled();
});
