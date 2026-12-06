import { Router } from 'express';
import type { z } from 'zod';
import { validate } from '../../common/middleware/validate.js';
import {
  type AuthRequest,
  authMiddleware,
  requireCreator,
  workerOnly,
} from '../auth/index.js';
import { reportService } from '../reports/reports.service.js';
import {
  createExpertSchema,
  expertParamsSchema,
  updateExpertSchema,
} from './experts.schemas.js';
import { expertService } from './experts.service.js';

const router = Router();

router.get('/', authMiddleware, async (req: AuthRequest, res) => {
  const result = await expertService.listExperts(requireCreator(req).id);
  res.json(result);
});

router.post(
  '/',
  authMiddleware,
  workerOnly,
  validate({ body: createExpertSchema }),
  async (req: AuthRequest, res) => {
    const data = req.body as z.infer<typeof createExpertSchema>;
    const result = await expertService.createExpert(
      requireCreator(req).id,
      data.full_name,
    );
    res.status(201).json(result);
  },
);

router.patch(
  '/:id',
  authMiddleware,
  workerOnly,
  validate({ params: expertParamsSchema, body: updateExpertSchema }),
  async (req: AuthRequest, res) => {
    const data = req.body as z.infer<typeof updateExpertSchema>;
    const creatorId = requireCreator(req).id;
    const result = await expertService.updateExpert(
      creatorId,
      req.params.id as string,
      data.full_name,
    );
    // ФИО эксперта есть в документе: скачанные заключения с ним — «изменены».
    await reportService.refreshReportsOfExpert(
      creatorId,
      req.params.id as string,
    );
    res.json(result);
  },
);

router.delete(
  '/:id',
  authMiddleware,
  workerOnly,
  validate({ params: expertParamsSchema }),
  async (req: AuthRequest, res) => {
    await expertService.deleteExpert(
      requireCreator(req).id,
      req.params.id as string,
    );
    res.json({ message: 'Expert deleted' });
  },
);

export default router;
