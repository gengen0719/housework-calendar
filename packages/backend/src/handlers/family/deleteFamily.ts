import { TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { FAMILY_DELETION_CONFIRMATION } from '@housework/shared';
import { z } from 'zod';
import { docClient, tables } from '../../lib/dynamoClient';
import { ApiError } from '../../lib/errors';
import { requireAdmin } from '../../middleware/requireAdmin';
import type { AuthContext } from '../../middleware/requireAuth';
import { requireMembership } from '../../middleware/requireMembership';
import { enqueueFamilyDeletion } from '../../services/familyDeletionQueue';

const schema = z.strictObject({
  familyId: z.string().min(1),
  confirmation: z.literal(FAMILY_DELETION_CONFIRMATION),
});

export async function deleteFamily(auth: AuthContext, readBody: () => unknown) {
  const { userId, familyId } = requireAdmin(requireMembership(auth));
  const parsed = schema.safeParse(readBody());
  // 古い画面での操作やセッション再発行でも、表示した家庭以外には適用しない。
  if (!parsed.success || parsed.data.familyId !== familyId)
    throw new ApiError(422, 'INVALID_REQUEST');

  // SQSに届く前に家庭を利用停止しない。同時に依頼された場合は先に確定したIDを維持する。
  const requestId = await enqueueFamilyDeletion(familyId);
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
              'SET deletionRequestId = if_not_exists(deletionRequestId, :requestId) REMOVE currentInvitationToken, currentInvitationId',
            ExpressionAttributeValues: { ':requestId': requestId },
          },
        },
      ],
    }),
  );
}
