import { handler } from '../../src/entries/notify';
import { logger } from '../../src/lib/logger';
import { FAKE_U10_RETRY_KEY, FAKE_U10_BACKUP_NAME } from '../fixtures/fakeSecrets';
import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
import { mockClient } from 'aws-sdk-client-mock';
import {
  CloudWatchClient,
  GetMetricStatisticsCommand,
  PutMetricDataCommand,
} from '@aws-sdk/client-cloudwatch';
import {
  DynamoDBClient,
  ListBackupsCommand,
  CreateBackupCommand,
  DescribeBackupCommand,
  DeleteBackupCommand,
} from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  DeleteCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import {
  watchdog,
  auditCompletionChecks,
  checkCompletion,
  checkStagingHealth,
  queueAge,
  cleanup,
  backup,
  ownedBackup,
} from '../../src/services/notificationMaintenanceService';
import * as repo from '../../src/repositories/notificationRepository';
import * as bodies from '../../src/repositories/notificationPayloadRepository';
import * as alert from '../../src/services/operationalAlertService';
const cw = mockClient(CloudWatchClient),
  db = mockClient(DynamoDBClient),
  doc = mockClient(DynamoDBDocumentClient);
const tableArn = 'arn:aws:dynamodb:ap-northeast-1:123456789012:table/dispatches';
beforeEach(() => {
  cw.reset();
  db.reset();
  doc.reset();
  doc.on(QueryCommand).resolves({ Items: [] });
  process.env.ENV = 'staging';
  vi.stubEnv('MONITOR_API_FUNCTION', 'api-fn');
  vi.stubEnv('MONITOR_LINE_FUNCTION', 'line-fn');
  vi.stubEnv('AWS_LAMBDA_FUNCTION_NAME', 'notify-fn');
  vi.stubEnv('MONITOR_ALERT_TOPIC', 'alerts');
  vi.stubEnv('CALENDAR_TABLE', 'calendar');
  process.env.NOTIFICATION_QUEUE_NAME = 'work';
  process.env.NOTIFICATION_DISPATCHES_TABLE = 'dispatches';
  process.env.NOTIFICATION_DISPATCHES_ARN = tableArn;
  vi.spyOn(alert, 'operationalAlert').mockResolvedValue();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
describe('予定時刻後の完了確認と欠測', () => {
  const trigger = { kind: 'dailyReminder', targetDate: '2027-01-31' } as const;
  const checkAt = Date.parse('2027-01-31T07:05:00Z');
  const cleanupAt = Date.parse('2027-01-31T08:00:00Z');
  const key = { pk: `OPS#completionCheck#dailyReminder#${checkAt}`, sk: 'META' };
  it('0件で完了した実行を正常として記録する', async () => {
    vi.spyOn(repo, 'getRun').mockResolvedValue({
      enumerationDone: true,
      expected: 0,
      completed: 0,
    } as never);
    doc.on(PutCommand).resolves({});
    await checkCompletion(trigger, checkAt);
    expect(alert.operationalAlert).not.toHaveBeenCalled();
    expect(doc.commandCalls(PutCommand)[0]!.args[0].input.Item).toMatchObject(key);
  });
  it('未完了なら通知して完了確認の実行を記録する', async () => {
    vi.spyOn(repo, 'getRun').mockResolvedValue({
      enumerationDone: true,
      expected: 2,
      completed: 1,
    } as never);
    doc.on(PutCommand).resolves({});
    doc.on(UpdateCommand).resolves({});
    await checkCompletion(trigger, checkAt);
    expect(alert.operationalAlert).toHaveBeenCalledWith('notify', 'runMissing', trigger);
    expect(doc.commandCalls(PutCommand)[1]!.args[0].input.Item).toMatchObject(key);
  });
  it('直近の対象時間帯だけ検査し、欠測なら警報する', async () => {
    doc.on(GetCommand).resolves({});
    doc.on(PutCommand).resolves({});
    doc.on(UpdateCommand).resolves({});
    await auditCompletionChecks(cleanupAt - 3_600_000);
    expect(doc.commandCalls(GetCommand)).toHaveLength(0);
    await auditCompletionChecks(cleanupAt);
    expect(doc.commandCalls(GetCommand)[0]!.args[0].input).toMatchObject({
      Key: key,
      ConsistentRead: true,
    });
    expect(alert.operationalAlert).toHaveBeenCalledWith(
      'notify',
      'completionCheckMissing',
      expect.objectContaining(trigger),
    );
  });
  it('確認の記録が存在すれば欠測警報を送らない', async () => {
    doc.on(GetCommand).resolves({ Item: key });
    await auditCompletionChecks(cleanupAt);
    expect(alert.operationalAlert).not.toHaveBeenCalled();
  });
  it.each([
    ['09:00', '2027-02-01T10:00:00+09:00'],
    ['23:58', '2027-02-02T01:00:00+09:00'],
  ])('月次通知が%s配信の場合も前月末の確認を検査する', async (time, cleanupTime) => {
    vi.stubEnv('NOTIFICATION_MONTHLY_TIME', time);
    doc.on(GetCommand).resolves({});
    doc.on(PutCommand).resolves({});
    doc.on(UpdateCommand).resolves({});
    await auditCompletionChecks(Date.parse(cleanupTime));
    expect(alert.operationalAlert).toHaveBeenCalledWith(
      'notify',
      'completionCheckMissing',
      expect.objectContaining({ kind: 'monthlySummary', targetDate: '2027-01-31' }),
    );
  });
});
describe('起動と滞留の見守り', () => {
  it('固定したキューの直近5分を読む', async () => {
    cw.on(GetMetricStatisticsCommand).resolves({ Datapoints: [{ Maximum: 12 }, { Maximum: 3 }] });
    expect(await queueAge(1000000)).toBe(12);
    expect(cw.commandCalls(GetMetricStatisticsCommand)[0]!.args[0].input).toMatchObject({
      Namespace: 'AWS/SQS',
      Dimensions: [{ Name: 'QueueName', Value: 'work' }],
      StartTime: new Date(700000),
      EndTime: new Date(1000000),
    });
  });
  it.each([
    [{ name: 'ThrottlingException' }, 'ThrottlingException'],
    [{ code: 'ECONNRESET' }, 'ECONNRESET'],
    [{ name: FAKE_U10_RETRY_KEY, code: FAKE_U10_RETRY_KEY }, 'UNKNOWN'],
  ])(
    'キュー監視失敗は安全な原因 %s と内部障害1件だけを記録し再試行できる',
    async (fields, causeCode) => {
      vi.stubEnv('NOTIFICATIONS_ENABLED', 'true');
      vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2027-01-31T06:00:42Z'));
      const log = vi.spyOn(logger, 'error').mockImplementation(() => {});
      cw.on(GetMetricStatisticsCommand)
        .rejectsOnce(Object.assign(new Error(FAKE_U10_RETRY_KEY), fields))
        .resolves({});
      cw.on(PutMetricDataCommand).resolves({});

      await expect(handler({ operation: 'watchdog' })).rejects.toThrow('NOTIFY_ENTRY_FAILED');
      expect(log).toHaveBeenCalledExactlyOnceWith({
        event: 'NOTIFY_ENTRY_DIAGNOSTIC',
        operation: 'watchdog',
        stage: 'watchdog',
        errorCode: 'WATCHDOG_FAILED',
        watchdogStage: 'queueAge',
        causeCode,
      });
      await expect(handler({ operation: 'watchdog' })).resolves.toBeUndefined();
      expect(alert.operationalAlert).toHaveBeenCalledExactlyOnceWith('notify', 'internal');
      expect(cw.commandCalls(PutMetricDataCommand)).toHaveLength(1);
    },
  );
  it('ヘルスの書き込み失敗を読み取りと区別する', async () => {
    cw.on(GetMetricStatisticsCommand).resolves({});
    cw.on(PutMetricDataCommand).rejects(Object.assign(new Error(), { name: 'AbortError' }));
    await expect(watchdog(Date.parse('2027-01-31T06:00:42Z'))).rejects.toMatchObject({
      stage: 'putMetricData',
      causeCode: 'AbortError',
    });
  });
  it('予定前は正常値1を出す', async () => {
    cw.on(GetMetricStatisticsCommand).resolves({});
    cw.on(PutMetricDataCommand).resolves({});
    expect(await watchdog(Date.parse('2027-01-31T06:00:00Z'))).toBe(true);
    expect(cw.commandCalls(PutMetricDataCommand)[0]!.args[0].input.MetricData?.[0]?.Value).toBe(1);
  });
  describe('ステージングの追加監視', () => {
    const now = Date.parse('2027-01-31T06:00:42Z');
    beforeEach(() => {
      cw.on(GetMetricStatisticsCommand).resolves({});
      cw.on(PutMetricDataCommand).resolves({});
    });
    it('5分ごとの監視は12指標を集計してヘルス値だけを出す', async () => {
      const run = vi.spyOn(repo, 'getRun');
      const scheduledAt = Date.parse('2027-01-31T06:01:00Z');
      vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2027-01-31T06:02:42Z'));
      cw.on(GetMetricStatisticsCommand, { MetricName: 'Url5xxCount' }).resolves({
        Datapoints: [{ Sum: 1 }],
      });
      await checkStagingHealth(scheduledAt);
      const requests = cw.commandCalls(GetMetricStatisticsCommand).map(({ args }) => args[0].input);
      expect(requests).toHaveLength(12);
      expect(requests).not.toContainEqual(expect.objectContaining({ Namespace: 'AWS/SQS' }));
      expect(
        requests.every(({ EndTime }) => EndTime?.getTime() === Date.parse('2027-01-31T06:00:00Z')),
      ).toBe(true);
      expect(cw.commandCalls(PutMetricDataCommand)[0]!.args[0].input).toMatchObject({
        Namespace: 'Housework/staging',
        MetricData: [{ MetricName: 'NotifyHealth', Value: 0, Timestamp: new Date(scheduledAt) }],
      });
      expect(run).not.toHaveBeenCalled();
    });
    it('本番はキューだけを読む', async () => {
      vi.stubEnv('ENV', 'production');
      expect(await watchdog(now)).toBe(true);
      expect(cw.commandCalls(GetMetricStatisticsCommand)).toHaveLength(1);
    });
    it.each([
      ['AWS/Lambda', 'Throttles', 'FunctionName', 'notify-fn'],
      ['AWS/Lambda', 'Url5xxCount', 'FunctionName', 'api-fn'],
      ['AWS/Lambda', 'Url5xxCount', 'FunctionName', 'line-fn'],
      ['AWS/DynamoDB', 'ReadThrottleEvents', 'TableName', 'calendar'],
      ['AWS/DynamoDB', 'WriteThrottleEvents', 'TableName', 'calendar'],
      ['AWS/SNS', 'NumberOfNotificationsFailed', 'TopicName', 'alerts'],
    ])('%s %s %s=%s は1件で異常', async (Namespace, MetricName, Name, Value) => {
      cw.on(GetMetricStatisticsCommand, {
        Namespace,
        MetricName,
        Dimensions: [{ Name, Value }],
        Statistics: ['Sum'],
        StartTime: new Date('2027-01-31T05:55:00Z'),
        EndTime: new Date('2027-01-31T06:00:00Z'),
      }).resolves({ Datapoints: [{ Sum: 1 }] });
      expect(await watchdog(now)).toBe(false);
      expect(cw.commandCalls(PutMetricDataCommand)[0]!.args[0].input).toMatchObject({
        Namespace: 'Housework/staging',
        MetricData: [{ MetricName: 'NotifyHealth', Value: 0 }],
      });
    });
    it.each([20, 21])('直近1時間の無効な招待が%d回', async (count) => {
      cw.on(GetMetricStatisticsCommand, {
        Namespace: 'Housework/staging',
        MetricName: 'InvitationInvalidCount',
        StartTime: new Date('2027-01-31T05:00:00Z'),
        EndTime: new Date('2027-01-31T06:00:00Z'),
      }).resolves({ Datapoints: [{ Sum: 10 }, { Sum: count - 10 }] });
      expect(await watchdog(now)).toBe(count === 20);
    });
    it.each([24999, 25000])('Durationの最大値が%dms', async (Maximum) => {
      cw.on(GetMetricStatisticsCommand, {
        MetricName: 'Duration',
        Statistics: ['Maximum'],
      }).resolves({ Datapoints: [{ Maximum: 21000 }, { Maximum }] });
      expect(await watchdog(now)).toBe(Maximum < 25000);
    });
    it('指標の取得失敗を欠測と区別して0を出す', async () => {
      const log = vi.spyOn(logger, 'error').mockImplementation(() => {});
      cw.on(GetMetricStatisticsCommand, { MetricName: 'Throttles' }).rejects(
        Object.assign(new Error(FAKE_U10_RETRY_KEY), { name: 'TimeoutError' }),
      );
      expect(await watchdog(now)).toBe(false);
      expect(log).toHaveBeenCalledWith({
        event: 'STAGING_HEALTH_READ_FAILED',
        target: 'api',
        metric: 'Throttles',
        errorCode: 'TimeoutError',
      });
      expect(cw.commandCalls(PutMetricDataCommand)[0]!.args[0].input.MetricData?.[0]?.Value).toBe(
        0,
      );
    });
  });
  describe('runMissing の送信記録', () => {
    const now = Date.parse('2027-01-31T07:05:00Z');
    const daily = { kind: 'dailyReminder', targetDate: '2027-01-31' };
    const missingAlerts = () =>
      vi.mocked(alert.operationalAlert).mock.calls.filter(([, reason]) => reason === 'runMissing');

    beforeEach(() => {
      cw.on(GetMetricStatisticsCommand).resolves({});
      cw.on(PutMetricDataCommand).resolves({});
      vi.spyOn(repo, 'getRun').mockResolvedValue(undefined);

      const records = new Map<string, { attempt?: string; leaseUntil?: number }>();
      const conflict = Object.assign(new Error('condition failed'), {
        name: 'ConditionalCheckFailedException',
      });
      doc.on(PutCommand).callsFake(({ Item, ConditionExpression, ExpressionAttributeValues }) => {
        expect(ConditionExpression).toBe('attribute_not_exists(pk) OR leaseUntil <= :now');
        const record = records.get(Item.pk);
        if (record && (record.leaseUntil ?? Infinity) > ExpressionAttributeValues[':now'])
          throw conflict;
        records.set(Item.pk, { attempt: Item.attempt, leaseUntil: Item.leaseUntil });
        return {};
      });
      doc.on(UpdateCommand).callsFake((input) => {
        expect(input.ConditionExpression).toBe('attempt = :attempt');
        expect(input.UpdateExpression).toBe('REMOVE leaseUntil, attempt');
        expect(records.get(input.Key.pk)?.attempt).toBe(
          input.ExpressionAttributeValues[':attempt'],
        );
        records.set(input.Key.pk, {});
        return {};
      });
      doc.on(DeleteCommand).callsFake((input) => {
        expect(input.ConditionExpression).toBe('attempt = :attempt');
        expect(records.get(input.Key.pk)?.attempt).toBe(
          input.ExpressionAttributeValues[':attempt'],
        );
        records.delete(input.Key.pk);
        return {};
      });
    });

    it('未完了が続いても対象日ごとに初回だけ送信し、毎回ヘルスを更新する', async () => {
      vi.mocked(repo.getRun).mockResolvedValue({
        expected: 2,
        completed: 1,
        enumerationDone: true,
        ttl: 0,
      });
      expect(await watchdog(now)).toBe(false);
      expect(await watchdog(now + 60_000)).toBe(false);
      expect(missingAlerts()).toEqual([['notify', 'runMissing', daily]]);
      expect(repo.getRun).toHaveBeenCalledTimes(2);
      expect(cw.commandCalls(GetMetricStatisticsCommand, { Namespace: 'AWS/SQS' })).toHaveLength(2);
      expect(
        cw.commandCalls(PutMetricDataCommand).map(({ args }) => args[0].input.MetricData?.[0]),
      ).toEqual(
        [now, now + 60_000].map((instant) => ({
          MetricName: 'NotifyHealth',
          Value: 0,
          Unit: 'Count',
          Timestamp: new Date(instant),
        })),
      );

      expect(await watchdog(now + 86_400_000)).toBe(false);
      expect(missingAlerts().slice(1)).toEqual([
        ['notify', 'runMissing', { ...daily, targetDate: '2027-02-01' }],
        ['notify', 'runMissing', { ...daily, kind: 'monthlySummary' }],
      ]);
    });

    it('月末の日次と翌月初日の月次を別々に記録する', async () => {
      await watchdog(now);
      await watchdog(Date.parse('2027-02-01T09:04:59+09:00'));
      expect(missingAlerts()).toEqual([['notify', 'runMissing', daily]]);
      await watchdog(Date.parse('2027-02-01T09:05:00+09:00'));
      expect(missingAlerts()).toEqual([
        ['notify', 'runMissing', daily],
        ['notify', 'runMissing', { ...daily, kind: 'monthlySummary' }],
      ]);
    });

    it.each([
      ['dailyReminder', 'NOTIFICATION_DAILY_TIME', '23:55', '2027-02-01T00:00:00+09:00'],
      ['monthlySummary', 'NOTIFICATION_MONTHLY_TIME', '23:58', '2027-02-02T00:03:00+09:00'],
    ])('日付をまたいで予定から5分後に%sを監視する', async (kind, env, time, checkAt) => {
      vi.stubEnv(env, time);
      const trigger = { kind, targetDate: '2027-01-31' };
      const check = Date.parse(checkAt);
      vi.mocked(repo.getRun).mockImplementation(async (candidate) =>
        candidate.kind === kind && candidate.targetDate === trigger.targetDate
          ? undefined
          : { expected: 0, completed: 0, enumerationDone: true, ttl: 0 },
      );
      expect(await watchdog(check - 1)).toBe(true);
      expect(missingAlerts()).toHaveLength(0);
      expect(await watchdog(check)).toBe(false);
      expect(repo.getRun).toHaveBeenCalledWith(trigger);
      expect(missingAlerts()).toEqual([['notify', 'runMissing', trigger]]);
    });

    it('並行実行でも送信権を取った実行だけが送信する', async () => {
      expect(await Promise.all([watchdog(now), watchdog(now)])).toEqual([false, false]);
      expect(missingAlerts()).toHaveLength(1);
      expect(doc.commandCalls(UpdateCommand)).toHaveLength(1);
    });

    it('失敗時に送信権を解放できなければリース切れ後に再試行する', async () => {
      const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
      vi.mocked(alert.operationalAlert).mockRejectedValueOnce(new Error('SNS unavailable'));
      doc.on(DeleteCommand).rejectsOnce(new Error('DynamoDB unavailable'));

      await expect(watchdog(now)).rejects.toThrow('WATCHDOG_FAILED');
      clock.mockReturnValue(now + 59_999);
      expect(await watchdog(now + 59_999)).toBe(false);
      expect(missingAlerts()).toHaveLength(1);

      clock.mockReturnValue(now + 60_000);
      expect(await watchdog(now + 60_000)).toBe(false);
      expect(missingAlerts()).toHaveLength(2);
    });

    it('SNS送信に失敗してもヘルスを更新し、次回のチェックで再試行する', async () => {
      vi.mocked(alert.operationalAlert).mockRejectedValueOnce(
        new Error('OPERATIONAL_ALERT_FAILED'),
      );
      await expect(watchdog(now)).rejects.toMatchObject({
        message: 'WATCHDOG_FAILED',
        stage: 'runMissingAlert',
        causeCode: 'OPERATIONAL_ALERT_FAILED',
      });
      expect(cw.commandCalls(PutMetricDataCommand)[0]?.args[0].input.MetricData?.[0]?.Value).toBe(
        0,
      );
      expect(doc.commandCalls(DeleteCommand)).toHaveLength(1);
      expect(doc.commandCalls(UpdateCommand)).toHaveLength(0);

      expect(await watchdog(now + 60_000)).toBe(false);
      expect(await watchdog(now + 120_000)).toBe(false);
      expect(missingAlerts()).toEqual([
        ['notify', 'runMissing', daily],
        ['notify', 'runMissing', daily],
      ]);
    });
  });
  it('0家族の列挙完了も正常', async () => {
    cw.on(GetMetricStatisticsCommand).resolves({});
    cw.on(PutMetricDataCommand).resolves({});
    vi.spyOn(repo, 'getRun').mockResolvedValue({
      expected: 0,
      completed: 0,
      enumerationDone: true,
      ttl: 0,
    });
    expect(await watchdog(Date.parse('2027-01-31T07:05:00Z'))).toBe(true);
  });
  it('120秒の滞留は異常', async () => {
    cw.on(GetMetricStatisticsCommand).resolves({ Datapoints: [{ Maximum: 120 }] });
    cw.on(PutMetricDataCommand).resolves({});
    expect(await watchdog(Date.parse('2027-01-31T06:00:00Z'))).toBe(false);
  });
  it('監視自身の失敗を正常値で隠さない', async () => {
    cw.on(GetMetricStatisticsCommand).rejects(new Error('offline'));
    await expect(watchdog(0)).rejects.toThrow();
    expect(cw.commandCalls(PutMetricDataCommand)).toHaveLength(0);
  });
});
describe('本文の清掃', () => {
  it.each([23 * 3600000 - 1, 23 * 3600000, 24 * 3600000])('%sの保持境界', async (age) => {
    doc.on(GetCommand).resolves({});
    doc.on(PutCommand).resolves({});
    const now = Date.parse('2027-01-31T08:00:00Z');
    vi.spyOn(bodies, 'listPayloads')
      .mockResolvedValueOnce([
        {
          scheduledDate: '2027-01-29',
          dispatchKey: FAKE_U10_RETRY_KEY,
          scheduledAt: now - age,
          destination: 'group',
          text: 'body',
          ttl: 0,
        },
      ])
      .mockResolvedValue([]);
    const del = vi.spyOn(bodies, 'deletePayload').mockResolvedValue();
    await cleanup(now);
    expect(del).toHaveBeenCalledTimes(age >= 23 * 3600000 ? 1 : 0);
  });
  it('読込失敗では清掃完了カーソルを進めない', async () => {
    doc.on(GetCommand).resolves({});
    vi.spyOn(bodies, 'listPayloads').mockRejectedValue(new Error('offline'));
    await expect(cleanup(0)).rejects.toThrow();
    expect(doc.commandCalls(PutCommand)).toHaveLength(0);
  });
  it('清掃の停止した日から再開する', async () => {
    doc.on(GetCommand).resolves({ Item: { date: '2027-01-27' } });
    doc.on(PutCommand).resolves({});
    const list = vi.spyOn(bodies, 'listPayloads').mockResolvedValue([]);
    await cleanup(Date.parse('2027-01-31T08:00:00Z'));
    expect(list.mock.calls[0]?.[0]).toBe('2027-01-27');
  });
});
describe('期限切れ送信記録の清掃', () => {
  const now = Date.parse('2027-01-31T08:00:00Z');
  const expiryPk = 'EXPIRY#2027-01-31';
  const pointer = { pk: expiryPk, sk: 'pointer', targetPk: 'F#family', targetSk: 'dispatch' };

  beforeEach(() => {
    doc.on(GetCommand).resolves({ Item: { date: '2027-01-30' } });
    vi.spyOn(bodies, 'listPayloads').mockResolvedValue([]);
  });

  it('削除ポインタがあれば予約語を別名で参照して送信記録を削除する', async () => {
    doc.on(QueryCommand, { ExpressionAttributeValues: { ':pk': expiryPk } }).resolves({
      Items: [pointer],
    });
    doc.on(DeleteCommand).resolves({});

    await cleanup(now);

    expect(doc.commandCalls(DeleteCommand).map(({ args }) => args[0].input)).toEqual([
      {
        TableName: 'dispatches',
        Key: { pk: pointer.targetPk, sk: pointer.targetSk },
        ConditionExpression: 'attribute_not_exists(pk) OR #ttl <= :now',
        ExpressionAttributeNames: { '#ttl': 'ttl' },
        ExpressionAttributeValues: { ':now': Math.floor(now / 1000) },
      },
      { TableName: 'dispatches', Key: { pk: pointer.pk, sk: pointer.sk } },
    ]);
  });

  it('削除ポインタがなければ削除しない', async () => {
    await cleanup(now);
    expect(doc.commandCalls(DeleteCommand)).toHaveLength(0);
  });

  it.each([
    ['ValidationException', 'ValidationException'],
    [FAKE_U10_RETRY_KEY, 'UNKNOWN'],
  ])(
    '送信記録の削除失敗時は工程と許可された原因コードだけを記録する (%s)',
    async (name, causeCode) => {
      const log = vi.spyOn(logger, 'error').mockImplementation(() => {});
      doc.on(QueryCommand, { ExpressionAttributeValues: { ':pk': expiryPk } }).resolves({
        Items: [pointer],
      });
      doc.on(DeleteCommand).rejects(Object.assign(new Error(FAKE_U10_RETRY_KEY), { name }));

      await expect(cleanup(now)).rejects.toThrow('CLEANUP_FAILED');
      expect(log).toHaveBeenCalledExactlyOnceWith({
        event: 'NOTIFY_CLEANUP_FAILED',
        stage: 'deleteDispatch',
        causeCode,
      });
      expect(doc.commandCalls(DeleteCommand)).toHaveLength(1);
      expect(alert.operationalAlert).toHaveBeenCalledExactlyOnceWith('notify', 'cleanup');
    },
  );
});
describe('メタデータだけのバックアップ', () => {
  const now = Date.parse('2027-01-31T08:00:00Z');
  const own = {
    TableArn: tableArn,
    BackupArn: `${tableArn}/backup/owned`,
    BackupName: FAKE_U10_BACKUP_NAME,
    BackupCreationDateTime: new Date(now),
  };
  it('他の表や名前は削除対象にしない', () => {
    expect(ownedBackup(own)).toBe(true);
    expect(ownedBackup({ ...own, TableArn: 'another' })).toBe(false);
    expect(ownedBackup({ ...own, BackupName: 'other' })).toBe(false);
  });
  it('自テーブル名でのみ一覧を取る', async () => {
    db.on(ListBackupsCommand).resolves({ BackupSummaries: [own] });
    doc.on(PutCommand).resolves({});
    doc.on(QueryCommand).resolves({ Items: [] });
    await backup(now);
    expect(db.commandCalls(ListBackupsCommand)[0]!.args[0].input.TableName).toBe('dispatches');
    expect(db.commandCalls(CreateBackupCommand)).toHaveLength(0);
  });
  it('一覧から台帳の欠落を補う', async () => {
    db.on(ListBackupsCommand).resolves({ BackupSummaries: [own] });
    doc.on(PutCommand).resolves({});
    doc.on(QueryCommand).resolves({ Items: [] });
    await backup(now);
    expect(doc.commandCalls(PutCommand)[0]!.args[0].input.Item?.sk).toBe(own.BackupArn);
  });
  it('作成の応答不明でも一覧で照合し失敗を知らせる', async () => {
    db.on(ListBackupsCommand)
      .resolvesOnce({ BackupSummaries: [] })
      .resolves({ BackupSummaries: [own] });
    db.on(CreateBackupCommand).rejects(new Error('unknown'));
    doc.on(PutCommand).resolves({});
    doc.on(QueryCommand).resolves({ Items: [] });
    await expect(backup(now)).rejects.toThrow();
    expect(doc.commandCalls(PutCommand)).toHaveLength(1);
  });
  it('7日ちょうどは削除しない', async () => {
    db.on(ListBackupsCommand).resolves({ BackupSummaries: [own] });
    doc.on(PutCommand).resolves({});
    doc
      .on(QueryCommand)
      .resolves({ Items: [{ sk: own.BackupArn, createdAt: now - 7 * 86400000 }] });
    await backup(now);
    expect(db.commandCalls(DeleteBackupCommand)).toHaveLength(0);
  });
  it('7日超はDescribeで所有を確かめて削除', async () => {
    db.on(ListBackupsCommand).resolves({ BackupSummaries: [own] });
    doc.on(PutCommand).resolves({});
    doc
      .on(QueryCommand)
      .resolves({ Items: [{ sk: own.BackupArn, createdAt: now - 7 * 86400000 - 1 }] });
    db.on(DescribeBackupCommand).resolves({
      BackupDescription: {
        SourceTableDetails: { TableArn: tableArn },
        // U11: 所有確認に加え、削除可能な状態も確認する。
        BackupDetails: { BackupName: own.BackupName, BackupStatus: 'AVAILABLE' },
      },
    } as never);
    db.on(DeleteBackupCommand).resolves({});
    await backup(now);
    expect(db.commandCalls(DeleteBackupCommand)).toHaveLength(1);
  });
  it('Describeの表が違えば削除0回', async () => {
    db.on(ListBackupsCommand).resolves({ BackupSummaries: [own] });
    doc.on(PutCommand).resolves({});
    doc.on(QueryCommand).resolves({ Items: [{ sk: own.BackupArn, createdAt: 0 }] });
    db.on(DescribeBackupCommand).resolves({
      BackupDescription: { SourceTableDetails: { TableArn: 'other' } },
    } as never);
    await backup(now);
    expect(db.commandCalls(DeleteBackupCommand)).toHaveLength(0);
  });
  it.each(['describe', 'delete'])('削除済みの台帳を除去して次も清掃する（%s）', async (phase) => {
    db.on(ListBackupsCommand).resolves({ BackupSummaries: [own] });
    doc.on(PutCommand).resolves({});
    doc.on(DeleteCommand).resolves({});
    const stale = `${tableArn}/backup/stale`;
    const next = `${tableArn}/backup/next`;
    doc.on(QueryCommand).resolves({
      Items: [stale, next].map((sk) => ({ sk, createdAt: now - 8 * 86400000 })),
    });
    db.on(DescribeBackupCommand).resolves({
      BackupDescription: {
        SourceTableDetails: { TableArn: tableArn },
        BackupDetails: { BackupName: own.BackupName, BackupStatus: 'AVAILABLE' },
      },
    } as never);
    db.on(DeleteBackupCommand).resolves({});
    const missing = Object.assign(new Error('gone'), { name: 'BackupNotFoundException' });
    if (phase === 'describe') db.on(DescribeBackupCommand, { BackupArn: stale }).rejects(missing);
    else db.on(DeleteBackupCommand, { BackupArn: stale }).rejects(missing);
    await backup(now);
    expect(doc.commandCalls(DeleteCommand).map((c) => c.args[0].input.Key?.sk)).toEqual([
      stale,
      next,
    ]);
    expect(db.commandCalls(DeleteBackupCommand).at(-1)?.args[0].input.BackupArn).toBe(next);
  });
  it('Describeの他の障害では台帳を消さず失敗を返す', async () => {
    db.on(ListBackupsCommand).resolves({ BackupSummaries: [own] });
    doc.on(PutCommand).resolves({});
    doc.on(QueryCommand).resolves({ Items: [{ sk: own.BackupArn, createdAt: 0 }] });
    db.on(DescribeBackupCommand).rejects(new Error('offline'));
    await expect(backup(now)).rejects.toThrow('BACKUP_FAILED');
    expect(doc.commandCalls(DeleteCommand)).toHaveLength(0);
  });
});
