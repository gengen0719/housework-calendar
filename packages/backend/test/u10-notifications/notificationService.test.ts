import { afterEach, describe, expect, it, vi } from 'vitest';
import { err, ok } from '@housework/shared';
import { dispatchFamily } from '../../src/services/notificationService';
import { workflow, job } from './helpers/workflow';
import { FAKE_U10_GROUP_ID, FAKE_U10_OTHER_FAMILY_ID } from '../fixtures/fakeSecrets';
afterEach(() => vi.restoreAllMocks());
describe('家族ごとの配信', () => {
  it('変更された予定時刻を家族ごとの送信期限に使う', async () => {
    const w = workflow();
    const scheduledAt = Date.parse('2027-01-31T08:30:00Z');
    const scheduledJob = { ...job, scheduledAt };
    w.setNow(scheduledAt + 600000);
    expect(await dispatchFamily(scheduledJob, w.options)).toEqual({ outcome: 'sent' });
    expect(w.records.get(job.familyId)).toMatchObject({
      scheduledAt,
      expiresAt: scheduledAt + 900000,
    });
    w.setNow(scheduledAt + 900000);
    expect(
      await dispatchFamily({ ...scheduledJob, familyId: FAKE_U10_OTHER_FAMILY_ID }, w.options),
    ).toEqual({ outcome: 'expired' });
    expect(w.provider).toHaveBeenCalledTimes(1);
  });
  it('一度送った通知は再生成も再送もしない', async () => {
    const w = workflow();
    expect((await dispatchFamily(job, w.options)).outcome).toBe('sent');
    expect((await dispatchFamily(job, w.options)).outcome).toBe('duplicate');
    expect(w.provider).toHaveBeenCalledTimes(1);
    expect(w.prepare).toHaveBeenCalledTimes(1);
  });
  it('共有AC1.2.4 お知らせ先なしは外部送信0回', async () => {
    const w = workflow();
    w.unregister();
    expect(await dispatchFamily(job, w.options)).toEqual({ outcome: 'skipped' });
    expect(w.provider).not.toHaveBeenCalled();
    expect(w.alert).not.toHaveBeenCalled();
  });
  it.each([
    ['dailyReminder', 'DAILY_REMINDER_DISABLED', false],
    ['dailyReminder', 'DAILY_REMINDER_DISABLED', true],
    ['monthlySummary', 'MONTHLY_SUMMARY_DISABLED', false],
    ['monthlySummary', 'MONTHLY_SUMMARY_DISABLED', true],
  ] as const)('無効になった%sを送らない（%s、準備済み=%s）', async (kind, reason, prepared) => {
    const w = workflow();
    if (prepared) w.group.mockResolvedValueOnce(ok(FAKE_U10_GROUP_ID));
    w.group.mockResolvedValue(err(reason));
    if (kind === 'monthlySummary') w.setNow(Date.parse('2027-02-01T00:00:00Z'));
    expect(await dispatchFamily({ ...job, kind }, w.options)).toEqual({ outcome: 'skipped' });
    expect(w.records.get(job.familyId)).toMatchObject({
      state: 'skipped',
      failureReason: 'disabled',
    });
    expect(w.prepare).toHaveBeenCalledTimes(prepared ? 1 : 0);
    expect(w.provider).not.toHaveBeenCalled();
    expect(w.alert).not.toHaveBeenCalled();
    expect(w.bodies.size).toBe(0);
  });
  it.each(['confirmed', 'empty'] as const)('%sは正常省略', async (reason) => {
    const w = workflow();
    w.prepare.mockResolvedValue({ reason });
    expect((await dispatchFamily(job, w.options)).outcome).toBe('skipped');
    expect(w.provider).not.toHaveBeenCalled();
    expect(w.alert).not.toHaveBeenCalled();
  });
  it('初回直前の確定で止まる', async () => {
    const w = workflow();
    w.confirmed.mockResolvedValue(true);
    expect((await dispatchFamily(job, w.options)).outcome).toBe('skipped');
    expect(w.provider).not.toHaveBeenCalled();
  });
  it('一時失敗は最大3試行で止める', async () => {
    const w = workflow();
    w.provider.mockResolvedValue({
      accepted: false,
      retryable: true,
      reason: 'server',
      ambiguous: true,
    });
    await dispatchFamily(job, w.options);
    w.advance(5000);
    await dispatchFamily(job, w.options);
    w.advance(20000);
    expect((await dispatchFamily(job, w.options)).outcome).toBe('failed');
    expect(w.provider).toHaveBeenCalledTimes(3);
    expect(w.bodies.size).toBe(0);
  });
  it('恒久失敗は再試行せずその場で知らせる', async () => {
    const w = workflow();
    w.provider.mockResolvedValue({
      accepted: false,
      retryable: false,
      reason: 'permanent',
      ambiguous: false,
    });
    expect((await dispatchFamily(job, w.options)).outcome).toBe('failed');
    expect(w.alert).toHaveBeenCalledTimes(1);
  });
  it.each([false, true])(
    'SNS障害でもLINEの再送制約を保存する（再送可能=%s）',
    async (retryable) => {
      const w = workflow();
      w.provider.mockResolvedValueOnce({
        accepted: false,
        retryable,
        reason: retryable ? 'rateLimit' : 'permanent',
        ambiguous: false,
        retryAfterMs: 600000,
      });
      w.alert.mockRejectedValue(new Error('OPERATIONAL_ALERT_FAILED'));
      await expect(dispatchFamily(job, w.options)).rejects.toThrow();
      expect(w.records.get(job.familyId)?.leaseUntil).toBeUndefined();
      w.advance(180000);
      const result = await dispatchFamily(job, w.options);
      expect(result.outcome).toBe(retryable ? 'retry' : 'duplicate');
      expect(w.provider).toHaveBeenCalledTimes(1);
      if (retryable) {
        expect(result).toEqual({ outcome: 'retry', at: w.options.now() + 420000 });
        w.advance(420000);
        expect(await dispatchFamily(job, w.options)).toEqual({ outcome: 'sent' });
        expect(w.provider).toHaveBeenCalledTimes(2);
      }
    },
  );
  it('所有中の重複は仕事を残す', async () => {
    const w = workflow();
    w.failNextSent();
    await expect(dispatchFamily(job, w.options)).rejects.toThrow();
    expect((await dispatchFamily(job, w.options)).outcome).toBe('retry');
    expect(w.provider).toHaveBeenCalledTimes(1);
  });
  it('宛先変更後は別グループに複製しない', async () => {
    const w = workflow();
    w.provider.mockResolvedValueOnce({
      accepted: false,
      retryable: true,
      reason: 'connection',
      ambiguous: true,
    });
    await dispatchFamily(job, w.options);
    w.group.mockResolvedValue(ok(FAKE_U10_OTHER_FAMILY_ID));
    w.advance(5000);
    expect((await dispatchFamily(job, w.options)).outcome).toBe('failed');
    expect(w.provider).toHaveBeenCalledTimes(1);
  });
  it('期限後に送らない', async () => {
    const w = workflow();
    w.advance(900000);
    expect((await dispatchFamily(job, w.options)).outcome).toBe('expired');
    expect(w.provider).not.toHaveBeenCalled();
  });
  it('期限まで5秒未満なら送らない', async () => {
    const w = workflow();
    w.advance(895001);
    expect((await dispatchFamily(job, w.options)).outcome).toBe('expired');
    expect(w.provider).not.toHaveBeenCalled();
  });
  it('読込失敗で一部だけを送らない', async () => {
    const w = workflow();
    w.prepare.mockRejectedValue(new Error('private body'));
    await expect(dispatchFamily(job, w.options)).rejects.toThrow('NOTIFICATION_FAILED');
    expect(w.provider).not.toHaveBeenCalled();
    expect(JSON.stringify(w.alert.mock.calls)).not.toContain('private body');
  });
  it('保存した本文を失っても作り直さない', async () => {
    const w = workflow();
    w.provider.mockResolvedValueOnce({
      accepted: false,
      retryable: true,
      reason: 'rateLimit',
      ambiguous: false,
    });
    await dispatchFamily(job, w.options);
    w.advance(5000);
    w.bodies.clear();
    expect((await dispatchFamily(job, w.options)).outcome).toBe('failed');
    expect(w.prepare).toHaveBeenCalledTimes(1);
  });
});
