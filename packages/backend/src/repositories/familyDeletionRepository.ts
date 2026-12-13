import {
  DeleteCommand,
  QueryCommand,
  ScanCommand,
  TransactWriteCommand,
  type ScanCommandInput,
} from '@aws-sdk/lib-dynamodb';
import { jstDateOf } from '@housework/shared';
import { docClient, tables } from '../lib/dynamoClient';
import { mapWithConcurrency } from '../lib/promise';
import { findById } from './familyRepository';
import { dispatchTable, payloadTable } from './notificationRepository';

async function* scan(input: ScanCommandInput) {
  let cursor: Record<string, unknown> | undefined;
  do {
    const page = await docClient.send(
      new ScanCommand({ ...input, ConsistentRead: true, ExclusiveStartKey: cursor }),
    );
    yield* page.Items ?? [];
    cursor = page.LastEvaluatedKey;
  } while (cursor);
}

async function purgePartition(TableName: string, familyId: string) {
  // 先頭から消していく。途中で止まっても残った分から再開できる。
  for (;;) {
    const page = await docClient.send(
      new QueryCommand({
        TableName,
        KeyConditionExpression: 'familyId = :id',
        ExpressionAttributeValues: { ':id': familyId },
        ProjectionExpression: 'sk',
        ConsistentRead: true,
        Limit: 100,
      }),
    );
    if (!page.Items?.length) return;
    await mapWithConcurrency(page.Items, 6, async ({ sk }) => {
      await docClient.send(new DeleteCommand({ TableName, Key: { familyId, sk } }));
    });
  }
}

async function purgeNotifications(familyId: string) {
  const TableName = dispatchTable();
  for await (const row of scan({
    TableName,
    FilterExpression: 'pk = :family OR targetPk = :family OR sk = :job',
    ExpressionAttributeValues: { ':family': 'F#' + familyId, ':job': 'JOB#' + familyId },
    ProjectionExpression: 'pk, sk, retryKey, scheduledAt, #terminal',
    ExpressionAttributeNames: { '#terminal': 'terminal' },
  })) {
    const { pk, sk } = row;
    const Key = { pk, sk };
    // 本文には家族IDがない。配信記録を消す前に同じキーで削除する。
    if (row.retryKey) {
      await docClient.send(
        new DeleteCommand({
          TableName: payloadTable(),
          Key: { scheduledDate: jstDateOf(new Date(row.scheduledAt)), dispatchKey: row.retryKey },
        }),
      );
    }
    if (sk === 'JOB#' + familyId && row.terminal === false) {
      // 共有の集計に未完了のまま残さない。通知側と競合したら次回読み直す。
      await docClient.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Delete: {
                TableName,
                Key,
                ConditionExpression: '#terminal = :no',
                ExpressionAttributeNames: { '#terminal': 'terminal' },
                ExpressionAttributeValues: { ':no': false },
              },
            },
            {
              Update: {
                TableName,
                Key: { pk, sk: 'META' },
                UpdateExpression: 'ADD completed :one',
                ConditionExpression: 'attribute_exists(pk)',
                ExpressionAttributeValues: { ':one': 1 },
              },
            },
          ],
        }),
      );
    } else {
      await docClient.send(new DeleteCommand({ TableName, Key }));
    }
  }
}

export async function purgeFamily(familyId: string, now: number) {
  // GSI は結果整合なので、削除開始前に必ず本表で確認する。
  const family = await findById(familyId, { consistent: true });
  if (
    family?.deletionState !== 'pending' ||
    typeof family.deleteAfter !== 'number' ||
    family.deleteAfter > now
  )
    return;

  const owned = {
    FilterExpression: 'familyId = :id',
    ExpressionAttributeValues: { ':id': familyId },
  };
  const members = new Set<string>();
  for await (const row of scan({
    ...owned,
    TableName: tables.users(),
    ProjectionExpression: 'userId',
  })) {
    members.add(row.userId);
  }
  // アカウントを先に消すと、再試行で古い送り直し記録の持ち主を特定できなくなる。
  for await (const row of scan({
    TableName: tables.requestRecords(),
    ProjectionExpression: 'userId, idempotencyKey, expiresAt, familyId, #result.familyId, #target',
    ExpressionAttributeNames: { '#result': 'result', '#target': 'target' },
  })) {
    if (
      !members.has(row.userId) &&
      row.familyId !== familyId &&
      row.result?.familyId !== familyId &&
      row.target !== familyId
    )
      continue;
    await docClient.send(
      new DeleteCommand({
        TableName: tables.requestRecords(),
        Key: { userId: row.userId, idempotencyKey: row.idempotencyKey },
        ConditionExpression: 'attribute_not_exists(userId) OR expiresAt = :expiry',
        ExpressionAttributeValues: { ':expiry': row.expiresAt },
      }),
    );
  }

  for (const TableName of [tables.calendar(), tables.choreTypes(), tables.adjustments()]) {
    await purgePartition(TableName, familyId);
  }
  await purgeNotifications(familyId);

  async function removeOwned(TableName: string, Key: Record<string, string>) {
    await docClient.send(
      new DeleteCommand({
        TableName,
        Key,
        ConditionExpression: 'familyId = :id',
        ExpressionAttributeValues: owned.ExpressionAttributeValues,
      }),
    );
  }
  for (const [table, key] of [
    [tables.invitations(), 'token'],
    [tables.notificationGroups(), 'groupId'],
  ] as const) {
    for await (const row of scan({
      ...owned,
      TableName: table,
      ProjectionExpression: '#key',
      ExpressionAttributeNames: { '#key': key },
    })) {
      await removeOwned(table, { [key]: row[key] });
    }
  }
  for (const userId of members) await removeOwned(tables.users(), { userId });
  await docClient.send(
    new DeleteCommand({
      TableName: tables.families(),
      Key: { familyId },
      ConditionExpression: 'deletionState = :pending AND deleteAfter = :after',
      ExpressionAttributeValues: { ':pending': 'pending', ':after': family.deleteAfter },
    }),
  );
}
