import {
  DEFAULT_NFC_DAY_CUTOFF_HOUR,
  MAX_NFC_DAY_CUTOFF_HOUR,
  MIN_NFC_DAY_CUTOFF_HOUR,
  type NfcSettings,
} from '@housework/shared';
import { z } from 'zod';
import { ApiError } from '../../lib/errors';
import { requireAdmin } from '../../middleware/requireAdmin';
import type { AuthContext } from '../../middleware/requireAuth';
import { requireMembership } from '../../middleware/requireMembership';
import * as familyRepository from '../../repositories/familyRepository';

const settingsSchema = z.strictObject({
  dayCutoffHour: z.number().int().min(MIN_NFC_DAY_CUTOFF_HOUR).max(MAX_NFC_DAY_CUTOFF_HOUR),
});

export async function getNfcSettings(auth: AuthContext): Promise<NfcSettings> {
  const { familyId } = requireAdmin(requireMembership(auth));
  const family = await familyRepository.findById(familyId, { consistent: true });
  if (!family) throw new ApiError(404, 'NOT_FOUND');
  return { dayCutoffHour: family.nfcDayCutoffHour ?? DEFAULT_NFC_DAY_CUTOFF_HOUR };
}

export async function setNfcSettings(
  auth: AuthContext,
  readBody: () => unknown,
): Promise<NfcSettings> {
  const { familyId } = requireAdmin(requireMembership(auth));
  const parsed = settingsSchema.safeParse(readBody());
  if (!parsed.success) throw new ApiError(422, 'INVALID_REQUEST');
  await familyRepository.setNfcDayCutoffHour(familyId, parsed.data.dayCutoffHour);
  return parsed.data;
}
