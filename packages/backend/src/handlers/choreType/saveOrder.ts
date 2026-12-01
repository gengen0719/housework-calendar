import { z } from 'zod';
import { ApiError } from '../../lib/errors';
import { requireAdmin } from '../../middleware/requireAdmin';
import type { AuthContext } from '../../middleware/requireAuth';
import { requireMembership } from '../../middleware/requireMembership';
import * as choreTypeService from '../../services/choreTypeService';

const schema = z.object({
  purpose: z.enum(['regular', 'adhoc']),
  active: z.boolean(),
  choreTypeIds: z.array(z.string().min(1)).min(2),
});

export async function saveChoreTypeOrder(
  auth: AuthContext,
  readBody: () => unknown,
): Promise<void> {
  const ctx = requireAdmin(requireMembership(auth));
  const parsed = schema.safeParse(readBody());
  if (!parsed.success) throw new ApiError(422, 'INVALID_REQUEST');
  const ids = parsed.data.choreTypeIds;
  if (new Set(ids).size !== ids.length) throw new ApiError(422, 'INVALID_REQUEST');
  const result = await choreTypeService.saveDisplayOrder(ctx, parsed.data);
  if (!result.ok) throw new ApiError(409, result.reason);
}
