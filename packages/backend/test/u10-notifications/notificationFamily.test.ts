import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
import { mockClient } from 'aws-sdk-client-mock';
import {
  DynamoDBDocumentClient,
  GetCommand,
  ScanCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import {
  getMonthlySummarySettings,
  setMonthlySummarySettings,
} from '../../src/handlers/family/monthlySummarySettings';
import * as repo from '../../src/repositories/familyRepository';
import * as calendarRepo from '../../src/repositories/calendarRepository';
import {
  getNotificationGroup,
  listNotificationFamilies,
} from '../../src/services/familyMemberService';
import { listDutiesOn } from '../../src/services/calendarService';
import {
  FAKE_U10_FAMILY_ID,
  FAKE_U10_GROUP_ID,
  FAKE_U10_OTHER_FAMILY_ID,
} from '../fixtures/fakeSecrets';
const db = mockClient(DynamoDBDocumentClient);
beforeEach(() => {
  db.reset();
  process.env.FAMILIES_TABLE = 'families';
});
afterEach(() => vi.restoreAllMocks());
describe('通知用の家族列挙', () => {
  it('限定したScanで必要なIDだけ読む', async () => {
    db.on(ScanCommand).resolves({ Items: [{ familyId: FAKE_U10_FAMILY_ID }] });
    expect((await repo.listNotificationFamilies()).familyIds).toEqual([FAKE_U10_FAMILY_ID]);
    expect(db.commandCalls(ScanCommand)[0]!.args[0].input).toMatchObject({
      Limit: 100,
      ProjectionExpression: 'familyId',
    });
  });
  it('ページの続きの印を返す', async () => {
    db.on(ScanCommand).resolves({ Items: [], LastEvaluatedKey: { familyId: FAKE_U10_FAMILY_ID } });
    expect((await repo.listNotificationFamilies()).cursor).toEqual({
      familyId: FAKE_U10_FAMILY_ID,
    });
  });
  it('壊れた家族IDを黙って省かない', async () => {
    db.on(ScanCommand).resolves({ Items: [{}] });
    await expect(repo.listNotificationFamilies()).rejects.toThrow();
  });
  it('Scan失敗を全件なしとしない', async () => {
    db.on(ScanCommand).rejects(new Error('read'));
    await expect(repo.listNotificationFamilies()).rejects.toThrow();
  });
  it('空の家族はページ0件', async () => {
    db.on(ScanCommand).resolves({});
    const pages = [];
    for await (const p of listNotificationFamilies()) pages.push(p);
    expect(pages).toEqual([[]]);
  });
  it('続きの印で最後まで進む', async () => {
    db.on(ScanCommand)
      .resolvesOnce({
        Items: [{ familyId: FAKE_U10_FAMILY_ID }],
        LastEvaluatedKey: { familyId: FAKE_U10_FAMILY_ID },
      })
      .resolves({ Items: [{ familyId: FAKE_U10_OTHER_FAMILY_ID }] });
    const ids = [];
    for await (const p of listNotificationFamilies()) ids.push(...p);
    expect(ids).toEqual([FAKE_U10_FAMILY_ID, FAKE_U10_OTHER_FAMILY_ID]);
  });
});
describe('家族ごとの日次通知設定', () => {
  it.each([undefined, true, false])('設定が %s の家族の通知先を解決する', async (enabled) => {
    const ctx = { familyId: FAKE_U10_FAMILY_ID };
    db.on(GetCommand).resolves({
      Item: { ...ctx, notificationGroupId: FAKE_U10_GROUP_ID, dailyReminderEnabled: enabled },
    });
    const registered = { ok: true, value: FAKE_U10_GROUP_ID };
    expect(await getNotificationGroup(ctx, 'dailyReminder')).toEqual(
      enabled === false ? { ok: false, reason: 'DAILY_REMINDER_DISABLED' } : registered,
    );
    expect(await getNotificationGroup(ctx, 'monthlySummary')).toEqual(registered);
    expect(db.commandCalls(GetCommand)[0]?.args[0].input).toMatchObject({
      Key: ctx,
      ConsistentRead: true,
    });
  });
});
describe('家族ごとのまとめ通知設定', () => {
  const admin = { familyId: FAKE_U10_FAMILY_ID, userId: 'admin', role: 'admin' as const };
  it.each([undefined, true, false])(
    '設定 %s を表示し、まとめ通知にのみ適用する',
    async (enabled) => {
      const family = { familyId: admin.familyId };
      db.on(GetCommand).resolves({
        Item: { ...family, notificationGroupId: FAKE_U10_GROUP_ID, monthlySummaryEnabled: enabled },
      });
      const registered = { ok: true, value: FAKE_U10_GROUP_ID };
      expect(await getMonthlySummarySettings(admin)).toEqual({ enabled: enabled !== false });
      expect(await getNotificationGroup(family, 'dailyReminder')).toEqual(registered);
      expect(await getNotificationGroup(family, 'monthlySummary')).toEqual(
        enabled === false ? { ok: false, reason: 'MONTHLY_SUMMARY_DISABLED' } : registered,
      );
    },
  );

  it.each([true, false])('管理者の家族の設定を %s に保存する', async (enabled) => {
    db.on(UpdateCommand).resolves({});
    expect(await setMonthlySummarySettings(admin, () => ({ enabled }))).toEqual({ enabled });
    expect(db.commandCalls(UpdateCommand)[0]?.args[0].input).toMatchObject({
      Key: { familyId: admin.familyId },
      UpdateExpression: 'SET monthlySummaryEnabled = :enabled',
      ConditionExpression: 'attribute_exists(familyId)',
      ExpressionAttributeValues: { ':enabled': enabled },
    });
  });

  it('子供や別の家族を指定するリクエストは保存できない', async () => {
    await expect(
      setMonthlySummarySettings({ ...admin, role: 'child' }, () => ({ enabled: false })),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      setMonthlySummarySettings(admin, () => ({
        enabled: false,
        familyId: FAKE_U10_OTHER_FAMILY_ID,
      })),
    ).rejects.toMatchObject({ status: 422 });
    expect(db.commandCalls(UpdateCommand)).toHaveLength(0);
  });
});
describe('通知用の日付読取', () => {
  it.each(['todo', 'done', 'skipped'] as const)('状態%sを絞らず返す', async (status) => {
    const rows = [{ status }];
    vi.spyOn(calendarRepo, 'listDutiesOn').mockResolvedValue(rows as never);
    expect(await listDutiesOn({ familyId: FAKE_U10_FAMILY_ID }, '2027-01-31')).toEqual(rows);
  });
  it('家族と日付をそのまま持ち主へ渡す', async () => {
    const spy = vi.spyOn(calendarRepo, 'listDutiesOn').mockResolvedValue([]);
    await listDutiesOn({ familyId: FAKE_U10_OTHER_FAMILY_ID }, '2027-01-31');
    expect(spy).toHaveBeenCalledWith(FAKE_U10_OTHER_FAMILY_ID, '2027-01-31');
  });
  it('読み取り失敗を隠さない', async () => {
    vi.spyOn(calendarRepo, 'listDutiesOn').mockRejectedValue(new Error('read'));
    await expect(listDutiesOn({ familyId: FAKE_U10_FAMILY_ID }, '2027-01-31')).rejects.toThrow();
  });
});
