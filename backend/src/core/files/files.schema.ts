import { z } from 'zod';

const refType = z.string().regex(/^[a-z][a-z0-9_]{1,31}$/, 'Неверный вид');
const id = z.coerce.number().int().positive();

export const refQuery = z.object({ refType, refId: id });
export const uploadQuery = refQuery.extend({ caption: z.string().trim().max(200).default('') });
export const captionSchema = z.object({ caption: z.string().trim().max(200) });
export const reorderSchema = z.object({ refType, refId: z.number().int().positive(), ids: z.array(z.number().int().positive()).max(200) });
