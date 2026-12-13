import { TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { FAMILY_DELETION_CONFIRMATION } from '@housework/shared';
import { z } from 'zod';
import { docClient, tables } from '../../lib/dynamoClient';
import { ApiError } from '../../lib/errors';
import { requireAdmin } from '../../middleware/requireAdmin';
import type { AuthContext } from '../../middleware/requireAuth';
import { requireMembership } from '../../middleware/requireMembership';

const schema = z.strictObject({
  familyId: z.string().min(1),
  confirmation: z.literal(FAMILY_DELETION_CONFIRMATION),
});

export async function deleteFamily(auth: AuthContext, readBody: () => unknown, now: Date) {
  const { userId, familyId } = requireAdmin(requireMembership(auth));
  const parsed = schema.safeParse(readBody());
  // 古い画面での操作やセッション再発行でも、表示した家庭以外には適用しない。
  if (!parsed.success || parsed.data.familyId !== familyId)
    throw new ApiError(422, 'INVALID_REQUEST');

  // 権限の再確認と利用停止を一括で行う。実行中の Lambda（最長30秒）が終わってから消す。
  await docClient.send(
    new TransactWriteCommand({
      TransactItems: [
        {
          ConditionCheck: {
            TableName: tables.users(),
            Key: { userId },
            ConditionExpression: 'familyId = :id AND #role = :admin AND friendStatus = :friend',
            ExpressionAttributeNames: { '#role': 'role' },
            ExpressionAttributeValues: { ':id': familyId, ':admin': 'admin', ':friend': 'friend' },
          },
        },
        {
          Update: {
            TableName: tables.families(),
            Key: { familyId },
            ConditionExpression: 'attribute_exists(familyId)',
            UpdateExpression:
              'SET deletionState = :pending, deleteAfter = if_not_exists(deleteAfter, :after) REMOVE currentInvitationToken, currentInvitationId',
            ExpressionAttributeValues: { ':pending': 'pending', ':after': now.getTime() + 60000 },
          },
        },
      ],
    }),
  );
}
