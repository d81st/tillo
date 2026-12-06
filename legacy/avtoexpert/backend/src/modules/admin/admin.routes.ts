import { Router } from 'express';
import type { z } from 'zod';
import { validate } from '../../common/middleware/validate.js';
import { uuidParamsSchema } from '../../common/schemas/common.js';
import {
  type AuthRequest,
  adminMiddleware,
  authMiddleware,
  requireCreator,
  requireSession,
} from '../auth/index.js';
import {
  type AdminEventsQuery,
  type AdminReportsQuery,
  adminEventsQuerySchema,
  adminReportsQuerySchema,
  creatorCreateSchema,
  creatorRoleUpdateSchema,
  reportOwnerUpdateSchema,
  templateUploadSchema,
} from './admin.schemas.js';
import { adminService } from './admin.service.js';

const router = Router();

router.use(authMiddleware, adminMiddleware);

function getActorId(req: AuthRequest): string {
  return requireCreator(req).id;
}

router.get(
  '/reports',
  validate({ query: adminReportsQuerySchema }),
  async (req: AuthRequest, res) => {
    const query = req.query as unknown as AdminReportsQuery;
    const result = await adminService.listAllReports(query);
    res.json(result);
  },
);

router.get(
  '/reports/:id',
  validate({ params: uuidParamsSchema }),
  async (req: AuthRequest, res) => {
    const result = await adminService.getReportDetails(req.params.id as string);
    res.json(result);
  },
);

router.patch(
  '/reports/:id/owner',
  validate({ params: uuidParamsSchema, body: reportOwnerUpdateSchema }),
  async (req: AuthRequest, res) => {
    const { creatorId } = req.body as z.infer<typeof reportOwnerUpdateSchema>;
    const result = await adminService.changeReportOwner(
      getActorId(req),
      req.params.id as string,
      creatorId,
    );
    res.json(result);
  },
);

router.get('/creators', async (_req, res) => {
  const result = await adminService.listCreators();
  res.json(result);
});

/** Журнал действий по заключениям всего офиса. */
router.get(
  '/events',
  validate({ query: adminEventsQuerySchema }),
  async (req: AuthRequest, res) => {
    const query = req.query as unknown as AdminEventsQuery;
    res.json(await adminService.listEvents(query));
  },
);

/** Карточка работника: учётная запись, сводка, эксперты, устройства. */
router.get(
  '/creators/:id',
  validate({ params: uuidParamsSchema }),
  async (req: AuthRequest, res) => {
    res.json(await adminService.getCreatorCard(req.params.id as string));
  },
);

/** Новый сотрудник; временный пароль в ответе — единственный раз. */
router.post(
  '/creators',
  validate({ body: creatorCreateSchema }),
  async (req: AuthRequest, res) => {
    const body = req.body as z.infer<typeof creatorCreateSchema>;
    const result = await adminService.createCreator(
      getActorId(req),
      requireSession(req),
      body,
    );
    res.status(201).json(result);
  },
);

router.post(
  '/creators/:id/reset-password',
  validate({ params: uuidParamsSchema }),
  async (req: AuthRequest, res) => {
    const result = await adminService.resetCreatorPassword(
      getActorId(req),
      requireSession(req),
      req.params.id as string,
    );
    res.json(result);
  },
);

router.post(
  '/creators/:id/disable',
  validate({ params: uuidParamsSchema }),
  async (req: AuthRequest, res) => {
    const result = await adminService.disableCreator(
      getActorId(req),
      requireSession(req),
      req.params.id as string,
    );
    res.json(result);
  },
);

router.post(
  '/creators/:id/enable',
  validate({ params: uuidParamsSchema }),
  async (req: AuthRequest, res) => {
    const result = await adminService.enableCreator(
      getActorId(req),
      req.params.id as string,
    );
    res.json(result);
  },
);

router.patch(
  '/creators/:id/role',
  validate({ params: uuidParamsSchema, body: creatorRoleUpdateSchema }),
  async (req: AuthRequest, res) => {
    const { role } = req.body as z.infer<typeof creatorRoleUpdateSchema>;
    const result = await adminService.updateCreatorRole(
      getActorId(req),
      requireSession(req),
      req.params.id as string,
      role,
    );
    res.json(result);
  },
);

/** Завершить все сеансы сотрудника (украли телефон, а сам он вошёл недавно). */
router.post(
  '/creators/:id/sessions/revoke',
  validate({ params: uuidParamsSchema }),
  async (req: AuthRequest, res) => {
    const result = await adminService.revokeCreatorSessions(
      getActorId(req),
      requireSession(req),
      req.params.id as string,
    );
    res.json(result);
  },
);

router.get('/template', async (_req, res) => {
  const result = await adminService.getTemplateInfo();
  res.json(result);
});

router.post(
  '/template',
  validate({ body: templateUploadSchema }),
  async (req: AuthRequest, res) => {
    const { template } = req.body as z.infer<typeof templateUploadSchema>;
    const result = await adminService.uploadTemplate(
      getActorId(req),
      requireSession(req),
      template,
    );
    res.json(result);
  },
);

export default router;
