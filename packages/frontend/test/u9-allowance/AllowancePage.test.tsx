import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AllowancePage } from '../../src/pages/AllowancePage';
import { FAKE_CHILD_USER_ID_1 } from '../fixtures/fakeSecrets';
import { authorized, view } from './helpers/view';
describe('お小遣いの表示の境目', () => {
  it('月が不正なら専用の案内を出す', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(new Response('{"error":{"reason":"INVALID_MONTH"}}', { status: 422 })),
    );
    render(<AllowancePage authorized={authorized} onBack={() => undefined} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('月の指定が正しくありません');
  });
  it('調整だけの子供にゼロ円の案内を出さない', async () => {
    const value = view();
    value.allowances = [
      {
        ...value.allowances[0]!,
        lines: [],
        adjustments: [{ adjustmentId: FAKE_CHILD_USER_ID_1, amount: -200, reason: '減額' }],
        total: -200,
      },
    ];
    show(value);
    expect(await screen.findByRole('heading', { name: '太郎 -200円' })).toBeVisible();
    expect(screen.getByText('減額 -200円')).toBeVisible();
    expect(screen.queryByText(/記録はまだありません/)).toBeNull();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });
  function show(value = view(), role: 'admin' | 'child' = 'admin') {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(() => Promise.resolve(new Response(JSON.stringify(value)))),
    );
    return render(
      <AllowancePage
        authorized={authorized}
        role={role}
        currentUserId={FAKE_CHILD_USER_ID_1}
        onBack={() => undefined}
      />,
    );
  }
  it('済・×・未記録・代わってもらった回数が分母で、担当なしは達成扱いしない', async () => {
    show();
    const bar = await screen.findByRole('progressbar', { name: '太郎のお手伝いの達成率' });
    expect(bar).toHaveAttribute('aria-valuenow', '80');
    expect(bar).toHaveAttribute('aria-valuetext', '15回中12回完了（80%）');
    expect(screen.getByText('15回中12回完了')).toBeVisible();
    expect(screen.getByText('未記録 1回')).toBeVisible();
    expect(screen.getByText('やらなかった 1回')).toBeVisible();
    expect(screen.getByText('代わってもらった 1回')).toBeVisible();
    expect(screen.getByText('80%')).toBeVisible();
    expect(screen.getByText('お手伝いの担当はありません')).toBeVisible();
    expect(screen.getAllByRole('progressbar')).toHaveLength(1);
    expect(screen.queryByText('すべて達成')).toBeNull();
  });
  it('確定済みでも全件完了を見分けられ、加算やボーナス操作は増えない', async () => {
    const value = view({ confirmed: true });
    value.allowances[0]!.progress = { done: 12, skipped: 0, todo: 0, swappedOut: 0 };
    show(value);
    expect(await screen.findByText('すべて達成')).toBeVisible();
    expect(screen.getByText('100%')).toBeVisible();
    expect(screen.getByRole('heading', { name: '太郎 1,400円' })).toBeVisible();
    expect(screen.queryByRole('button', { name: /^加算・減額$|ボーナス/ })).toBeNull();
  });
  it('未記録がなくても交代が1回あれば全件達成にならない', async () => {
    const value = view();
    value.allowances[0]!.progress = { done: 299, skipped: 0, todo: 0, swappedOut: 1 };
    value.allowances[1]!.progress = { done: 0, skipped: 0, todo: 4, swappedOut: 0 };
    show(value, 'child');
    expect(await screen.findByText('代わってもらった 1回')).toBeVisible();
    expect(screen.getByText('99%')).toBeVisible();
    expect(screen.getByRole('progressbar', { name: '次郎のお手伝いの達成率' })).toHaveAttribute(
      'aria-valuenow',
      '0',
    );
    expect(screen.getByText('4回中0回完了')).toBeVisible();
    expect(screen.queryByText('すべて達成')).toBeNull();
  });
  it('管理者には自分の目印を付けない', async () => {
    show();
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByText(/あなた/)).toBeNull();
  });
  it('今日でない月はこの月の記録という', async () => {
    show(view({ today: '2027-02-01' }));
    expect(await screen.findByText('この月の記録はまだありません（0 円）')).toBeVisible();
  });
  it('ゼロ円の内訳も隠さない', async () => {
    const value = view();
    value.allowances = [value.allowances[0]!];
    value.allowances[0]!.lines[0]!.unitPrice = 0;
    value.allowances[0]!.lines[0]!.amount = 0;
    show(value);
    expect(await screen.findByText('皿洗い 0円 x 8回 = 0円')).toBeVisible();
    expect(screen.queryByText(/記録はまだ/)).toBeNull();
  });
  it('獲得したボーナスは本人のカードの目立つバナーと内訳に表示する', async () => {
    const value = view();
    value.allowances[0] = {
      ...value.allowances[0]!,
      perfectCompletionBonus: 500,
      perfectCompletionBonusTarget: 500,
      progress: { done: 1, skipped: 0, todo: 0, swappedOut: 0 },
      lines: [],
      total: 500,
    };
    value.allowances[1]!.perfectCompletionBonus = 0;
    show(value);
    const heading = await screen.findByRole('heading', { name: '太郎 500円' });
    const earned = within(heading.closest('section')!);
    const banner = within(earned.getByTestId('bonus-banner'));
    expect(banner.getByRole('heading', { name: '完全達成ボーナス獲得！ +500円' })).toBeVisible();
    expect(banner.getByText('全部やりきったね！すごい！')).toBeVisible();
    expect(earned.getByText('完全達成ボーナス 500円')).toBeVisible();
    expect(earned.queryByText(/記録はまだ/)).not.toBeInTheDocument();
    const unearned = screen.getByRole('heading', { name: '次郎 0円' }).closest('section')!;
    expect(within(unearned).queryByText(/完全達成ボーナス/)).not.toBeInTheDocument();
    expect(within(unearned).getByText(/記録はまだ/)).toBeVisible();
  });
  it('挑戦中は本人の設定額と、あと何回で獲得できるかを表示する', async () => {
    const value = view();
    value.allowances[0]!.perfectCompletionBonusTarget = 500;
    value.allowances[0]!.progress = { done: 12, skipped: 0, todo: 3, swappedOut: 0 };
    value.allowances[1]!.perfectCompletionBonusTarget = 750;
    show(value);
    const [first, second] = await screen.findAllByTestId('bonus-banner');
    expect(
      within(first!).getByRole('heading', { name: '完全達成で +500円 ボーナス！' }),
    ).toBeVisible();
    expect(within(first!).getByText('あと 3 回、ぜんぶ達成してゲットしよう！')).toBeVisible();
    expect(
      within(second!).getByRole('heading', { name: '完全達成で +750円 ボーナス！' }),
    ).toBeVisible();
    expect(
      within(second!).getByText('今月のお手伝いをぜんぶ達成するとゲットできるよ！'),
    ).toBeVisible();
  });
  it.each(['skipped', 'swappedOut'] as const)(
    '%s があると今月は対象外と表示する',
    async (missed) => {
      const value = view();
      value.allowances[0]!.perfectCompletionBonusTarget = 500;
      value.allowances[0]!.progress = { done: 12, skipped: 0, todo: 1, swappedOut: 0, [missed]: 1 };
      show(value);
      const banner = within(await screen.findByTestId('bonus-banner'));
      expect(banner.getByRole('heading', { name: '完全達成ボーナス 500円' })).toBeVisible();
      expect(banner.getByText('今月は対象外（来月またチャレンジしよう！）')).toBeVisible();
      expect(screen.queryByText(/あと.*ぜんぶ達成/)).toBeNull();
    },
  );
  it('単価が違う内訳は別々に出す', async () => {
    const value = view();
    const child = value.allowances[0]!;
    child.lines = [
      { ...child.lines[0]!, count: 3, amount: 300 },
      { ...child.lines[0]!, unitPrice: 120, count: 1, amount: 120 },
    ];
    child.total = 420;
    show(value);
    expect(await screen.findByText('皿洗い 100円 x 3回 = 300円')).toBeVisible();
    expect(screen.getByText('皿洗い 120円 x 1回 = 120円')).toBeVisible();
  });
  it('調整の理由と金額は文字で描き、合計を再計算しない', async () => {
    const value = view();
    value.allowances[0]!.adjustments = [
      { adjustmentId: FAKE_CHILD_USER_ID_1, amount: -300, reason: '<img src=x>' },
    ];
    value.allowances[0]!.total = -200;
    const { container } = show(value);
    expect(await screen.findByText('<img src=x> -300円')).toBeVisible();
    expect(screen.getByRole('heading', { name: '太郎 -200円' })).toBeVisible();
    expect(container.querySelector('img')).toBeNull();
  });
  it('範囲の端で月ボタンを無効にする', async () => {
    show(view({ firstMonth: view().month, lastMonth: view().month }));
    await screen.findByRole('heading', { level: 1 });
    expect(screen.getByRole('button', { name: '前の月' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '次の月' })).toBeDisabled();
  });
  it('メンバーでないときは共通の案内', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          new Response('{"error":{"reason":"NOT_FAMILY_MEMBER"}}', { status: 403 }),
        ),
    );
    render(<AllowancePage authorized={authorized} onBack={() => undefined} />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'このアプリは家族のメンバーだけが使えます',
    );
  });
  it('戻るは受け取った操作を呼ぶ', async () => {
    const back = vi.fn();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(() => new Promise(() => undefined)),
    );
    render(<AllowancePage authorized={authorized} onBack={back} />);
    expect(screen.getByRole('status')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '戻る' }));
    expect(back).toHaveBeenCalledTimes(1);
  });
});
