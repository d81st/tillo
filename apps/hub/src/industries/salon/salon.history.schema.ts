import { z } from 'zod';

/** Формула краски так, как её записывает мастер: номер, оксид, время. */
export const colorNoteSchema = z.object({
  formula: z.string().trim().min(2, 'Напишите формулу').max(400, 'Формула — до 400 символов'),
  visitId: z.number().int().positive().optional(),
});
