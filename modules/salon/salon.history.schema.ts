import { z } from 'zod';

/** Формула краски так, как её записывает мастер: номер, оксид, время. */
export const colorNoteSchema = z.object({
  formula: z.string().trim().min(2, 'Напишите формулу').max(400, 'Формула — до 400 символов'),
  visitId: z.number().int().positive().optional(),
});

const id = z.number().int().positive();

export const customerHistorySchema = z.object({ id });
export const colorNoteInputSchema = colorNoteSchema.extend({ id });
/** Фото клиента: уже сжатый на экране JPEG (до 500 КБ), к визиту — по желанию */
export const addPhotoSchema = z.object({
  id,
  visitId: id.optional(),
  photo: z.file().max(500 * 1024, 'Фото больше 500 КБ').mime('image/jpeg', 'Пришлите фото JPEG'),
});
export const photoIdSchema = z.object({ id });
