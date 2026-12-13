import { QueryCommand } from '@aws-sdk/lib-dynamodb';
import { docClient, tables } from '../lib/dynamoClient';
import { purgeFamily } from '../repositories/familyDeletionRepository';

/** イベントの入力から削除対象を受け取らない。失敗時は家族の印が残り、次の定期実行で再開する。 */
export async function handler() {
  const now = Date.now();
  let cursor: Record<string, unknown> | undefined;
  let failed = false;
  do {
    const page = await docClient.send(
      new QueryCommand({
        TableName: tables.families(),
        IndexName: 'pending-deletions',
        KeyConditionExpression: 'deletionState = :pending AND deleteAfter <= :now',
        ExpressionAttributeValues: { ':pending': 'pending', ':now': now },
        ExclusiveStartKey: cursor,
      }),
    );
    for (const item of page.Items ?? []) {
      try {
        await purgeFamily(item.familyId, now);
      } catch {
        failed = true;
      }
    }
    cursor = page.LastEvaluatedKey;
  } while (cursor);
  if (failed) throw new Error('FAMILY_DELETION_FAILED');
}
