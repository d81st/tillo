import { z } from 'zod';

export const setItemStatusSchema = z.object({ status: z.enum(['cooking', 'ready', 'served']) });
