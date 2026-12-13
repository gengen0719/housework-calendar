import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { mockClient } from 'aws-sdk-client-mock';
import {
  DynamoDBDocumentClient,
  QueryCommand,
  ScanCommand,
  GetCommand,
  DeleteCommand,
  TransactWriteCommand,
} from '@aws-sdk/lib-dynamodb';
import { deleteFamily } from '../src/handlers/family/deleteFamily';
import { handler } from '../src/entries/purgeFamilies';
import {
  getUserStatus,
  findUserByLineId,
  getNotificationGroup,
} from '../src/services/familyMemberService';
const db = mockClient(DynamoDBDocumentClient);
const admin = { userId: 'second', familyId: 'A', role: 'admin' } as const;
const body = { familyId: 'A', confirmation: '確認しました' };
const pending = { familyId: 'A', deletionState: 'pending', deleteAfter: 1, adminUserId: 'moved' };
beforeEach(() => {
  db.reset();
  for (const name of [
    'FAMILIES',
    'USERS',
    'INVITATIONS',
    'NOTIFICATION_GROUPS',
    'CHORE_TYPES',
    'CALENDAR',
    'ADJUSTMENTS',
    'REQUEST_RECORDS',
    'NOTIFICATION_DISPATCHES',
    'NOTIFICATION_PAYLOADS',
  ])
    vi.stubEnv(name + '_TABLE', name);
});
afterEach(() => vi.unstubAllEnvs());
describe('家庭の廃止', () => {
  it('管理者以外、確認文の不一致、画面と所属の不一致を拒否する', async () => {
    await expect(
      deleteFamily({ ...admin, role: 'child' }, () => body, new Date()),
    ).rejects.toMatchObject({ status: 403 });
    for (const invalid of [
      { ...body, confirmation: '確認しました ' },
      { familyId: 'A' },
      undefined,
      { ...body, familyId: 'B' },
    ]) {
      await expect(deleteFamily(admin, () => invalid, new Date())).rejects.toMatchObject({
        status: 422,
      });
    }
    expect(db.calls()).toHaveLength(0);
  });
  it('権限を再確認し、招待の失効と削除予約を一括で行う', async () => {
    db.on(TransactWriteCommand).resolves({});
    await deleteFamily(admin, () => body, new Date(1000));
    expect(db.commandCalls(TransactWriteCommand)[0]?.args[0].input.TransactItems).toMatchObject([
      {
        ConditionCheck: {
          Key: { userId: 'second' },
          ExpressionAttributeValues: { ':id': 'A', ':admin': 'admin' },
        },
      },
      {
        Update: {
          Key: { familyId: 'A' },
          UpdateExpression: expect.stringContaining('REMOVE currentInvitationToken'),
          ExpressionAttributeValues: { ':after': 61000 },
        },
      },
    ]);
  });
  it('受付後は既存セッション、LINE操作、通知を止める', async () => {
    db.on(GetCommand)
      .resolves({ Item: pending })
      .on(GetCommand, { TableName: 'USERS' })
      .resolves({ Item: admin });
    db.on(QueryCommand).resolves({ Items: [admin] });
    expect((await getUserStatus('second')).ok).toBe(false);
    expect((await findUserByLineId('line')).ok).toBe(false);
    expect(await getNotificationGroup(admin)).toMatchObject({
      reason: 'FAMILY_DELETED',
    });
  });
  it('索引が古くても廃止対象外の家庭は消さない', async () => {
    db.on(QueryCommand).resolves({ Items: [{ familyId: 'A' }] });
    db.on(GetCommand).resolves({ Item: { familyId: 'A' } });
    await handler();
    expect(db.commandCalls(DeleteCommand)).toHaveLength(0);
    expect(db.commandCalls(ScanCommand)).toHaveLength(0);
  });
  it('全ページを処理し、現在の家族全員と紐づくデータだけを削除する', async () => {
    db.on(GetCommand).resolves({ Item: pending });
    db.on(QueryCommand)
      .resolves({ Items: [] })
      .on(QueryCommand, { IndexName: 'pending-deletions' })
      .resolves({ Items: [pending] });
    for (const TableName of ['CALENDAR', 'CHORE_TYPES', 'ADJUSTMENTS'])
      db.on(QueryCommand, { TableName })
        .resolvesOnce({ Items: [{ sk: 'row' }] })
        .resolves({ Items: [] });
    db.on(ScanCommand, { TableName: 'USERS' })
      .resolvesOnce({ Items: [], LastEvaluatedKey: { userId: 'cursor' } })
      .resolves({ Items: [admin, { userId: 'child' }, { userId: 'otherAdmin' }] });
    db.on(ScanCommand, { TableName: 'REQUEST_RECORDS' }).resolves({
      Items: [
        { userId: 'child', idempotencyKey: 'one', expiresAt: 9 },
        { userId: 'moved', idempotencyKey: 'two', result: { familyId: 'A' }, expiresAt: 9 },
        { userId: 'moved', idempotencyKey: 'three', result: { familyId: 'B' }, expiresAt: 9 },
      ],
    });
    db.on(ScanCommand, { TableName: 'NOTIFICATION_DISPATCHES' }).resolves({
      Items: [
        { pk: 'F#A', sk: 'daily', retryKey: 'key', scheduledAt: 1 },
        { pk: 'EXPIRY#date', sk: 'pointer' },
        { pk: 'RUN#date', sk: 'JOB#A', terminal: false },
      ],
    });
    db.on(ScanCommand, { TableName: 'INVITATIONS' }).resolves({
      Items: [{ token: 'old' }, { token: 'current' }],
    });
    db.on(ScanCommand, { TableName: 'NOTIFICATION_GROUPS' }).resolves({
      Items: [{ groupId: 'g' }],
    });
    db.on(DeleteCommand).resolves({});
    db.on(TransactWriteCommand).resolves({});
    await handler();
    expect(db.commandCalls(ScanCommand, { TableName: 'USERS' })[1]?.args[0].input).toMatchObject({
      ExclusiveStartKey: { userId: 'cursor' },
      ConsistentRead: true,
      FilterExpression: 'familyId = :id',
      ExpressionAttributeValues: { ':id': 'A' },
    });
    const deleted = db.commandCalls(DeleteCommand).map((c) => c.args[0].input);
    expect(deleted.filter((d) => d.TableName === 'USERS').map((d) => d.Key?.userId)).toEqual([
      'second',
      'child',
      'otherAdmin',
    ]);
    expect(
      deleted.filter((d) => d.TableName === 'REQUEST_RECORDS').map((d) => d.Key?.idempotencyKey),
    ).toEqual(['one', 'two']);
    expect(deleted.map((d) => d.TableName)).toEqual([
      'REQUEST_RECORDS',
      'REQUEST_RECORDS',
      'CALENDAR',
      'CHORE_TYPES',
      'ADJUSTMENTS',
      'NOTIFICATION_PAYLOADS',
      'NOTIFICATION_DISPATCHES',
      'NOTIFICATION_DISPATCHES',
      'INVITATIONS',
      'INVITATIONS',
      'NOTIFICATION_GROUPS',
      'USERS',
      'USERS',
      'USERS',
      'FAMILIES',
    ]);
    expect(db.commandCalls(TransactWriteCommand)).toHaveLength(1);
  });
  it('途中失敗時は削除予約を残す', async () => {
    db.on(GetCommand).resolves({ Item: pending });
    db.on(QueryCommand).resolves({ Items: [pending] });
    db.on(ScanCommand).rejects(new Error('read'));
    await expect(handler()).rejects.toThrow('FAMILY_DELETION_FAILED');
    expect(db.commandCalls(DeleteCommand)).toHaveLength(0);
  });
});
