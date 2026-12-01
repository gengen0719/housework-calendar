import type { MonthlySummarySettings } from '@housework/shared';
import { z } from 'zod';
import { ApiError } from '../../lib/errors';
import { requireAdmin } from '../../middleware/requireAdmin';
import type { AuthContext } from '../../middleware/requireAuth';
import { requireMembership } from '../../middleware/requireMembership';
import * as familyRepository from '../../repositories/familyRepository';

const settingsSchema = z.strictObject({ enabled: z.boolean() });

export async function getMonthlySummarySettings(
  auth: AuthContext,
): Promise<MonthlySummarySettings> {
  const { familyId } = requireAdmin(requireMembership(auth));
  const family = await familyRepository.findById(familyId, { consistent: true });
  if (!family) throw new ApiError(404, 'NOT_FOUND');
  return { enabled: family.monthlySummaryEnabled !== false };
}

export async function setMonthlySummarySettings(
  auth: AuthContext,
  readBody: () => unknown,
): Promise<MonthlySummarySettings> {
  const { familyId } = requireAdmin(requireMembership(auth));
  const parsed = settingsSchema.safeParse(readBody());
  if (!parsed.success) throw new ApiError(422, 'INVALID_REQUEST');
  await familyRepository.setMonthlySummaryEnabled(familyId, parsed.data.enabled);
  return parsed.data;
}
