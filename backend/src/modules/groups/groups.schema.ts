import { z } from 'zod';
import { GROUP_SHARE_KEYS } from '../../catalog/directions.js';

const name = z.string().trim().min(1, 'Укажите название группы').max(60, 'Название — до 60 символов');

export const createGroupSchema = z.object({
  name,
  businessIds: z.array(z.number().int().positive()).min(2, 'В группе — хотя бы два бизнеса').max(30),
});

export const renameGroupSchema = z.object({ name });

export const groupMemberSchema = z.object({ businessId: z.number().int().positive() });

export const groupSharesSchema = z.object({ shares: z.array(z.enum(GROUP_SHARE_KEYS)).max(GROUP_SHARE_KEYS.length) });
