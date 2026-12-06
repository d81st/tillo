import { Router } from 'express';
import type { z } from 'zod';
import { uploadPhotos } from '../../common/middleware/upload.js';
import { validate } from '../../common/middleware/validate.js';
import {
  photoParamsSchema,
  uuidParamsSchema,
} from '../../common/schemas/common.js';
import {
  type AuthRequest,
  authMiddleware,
  requireCreator,
  workerOnly,
} from '../auth/index.js';
import { docGenerationLimiter } from './reports.limit.js';
import {
  autosaveSchema,
  createReportSchema,
  deleteReportSchema,
  photoPatchSchema,
  reportNumberQuerySchema,
  reportsQuerySchema,
  type Step4Input,
  sparePartSuggestionsQuerySchema,
  step2Schema,
  step3Schema,
  step4Schema,
  step5Schema,
} from './reports.schema.js';
import { reportService } from './reports.service.js';

const router = Router();

function getCreatorId(req: AuthRequest) {
  return requireCreator(req).id;
}

/**
 * Чьё заключение читаем: работник — только своё, администратор — любое
 * (только просмотр и скачивание, изменения закрыты `workerOnly`).
 */
async function readerScope(req: AuthRequest) {
  const me = requireCreator(req);
  if (me.role !== 'admin') return me.id;
  return reportService.ownerOf(req.params.id as string);
}

router.post(
  '/',
  authMiddleware,
  workerOnly,
  validate({ body: createReportSchema }),
  async (req: AuthRequest, res) => {
    const data = req.body as z.infer<typeof createReportSchema>;
    const result = await reportService.createReport(getCreatorId(req), data);
    res.status(201).json(result);
  },
);

router.patch(
  '/:id/step-1',
  authMiddleware,
  workerOnly,
  validate({ params: uuidParamsSchema, body: createReportSchema }),
  async (req: AuthRequest, res) => {
    const { status, summary } = await reportService.saveStep1(
      req.params.id as string,
      getCreatorId(req),
      req.body as z.infer<typeof createReportSchema>,
    );
    res.json({ message: 'Step 1 saved', status, summary });
  },
);

router.patch(
  '/:id/step-2',
  authMiddleware,
  workerOnly,
  validate({ params: uuidParamsSchema, body: step2Schema }),
  async (req: AuthRequest, res) => {
    const { status, summary } = await reportService.saveStep2(
      req.params.id as string,
      getCreatorId(req),
      req.body,
    );
    res.json({ message: 'Step 2 saved', status, summary });
  },
);

router.patch(
  '/:id/step-3',
  authMiddleware,
  workerOnly,
  validate({ params: uuidParamsSchema, body: step3Schema }),
  async (req: AuthRequest, res) => {
    const { status, summary } = await reportService.saveStep3(
      req.params.id as string,
      getCreatorId(req),
      req.body,
    );
    res.json({ message: 'Step 3 saved', status, summary });
  },
);

router.patch(
  '/:id/step-4',
  authMiddleware,
  workerOnly,
  validate({ params: uuidParamsSchema, body: step4Schema }),
  async (req: AuthRequest, res) => {
    const { status, summary } = await reportService.saveStep4(
      req.params.id as string,
      getCreatorId(req),
      req.body as Step4Input,
    );
    res.json({ message: 'Step 4 saved', status, summary });
  },
);

router.patch(
  '/:id/step-5',
  authMiddleware,
  workerOnly,
  validate({ params: uuidParamsSchema, body: step5Schema }),
  async (req: AuthRequest, res) => {
    const { status, summary } = await reportService.saveStep5(
      req.params.id as string,
      getCreatorId(req),
    );
    res.json({ message: 'Step 5 saved', status, summary });
  },
);

router.patch(
  '/:id/autosave',
  authMiddleware,
  workerOnly,
  validate({ params: uuidParamsSchema, body: autosaveSchema }),
  async (req: AuthRequest, res) => {
    const { version, status, summary } = await reportService.autosave(
      req.params.id as string,
      getCreatorId(req),
      req.body as Record<string, unknown>,
    );
    res.json({ saved_at: new Date().toISOString(), version, status, summary });
  },
);

router.get(
  '/',
  authMiddleware,
  validate({ query: reportsQuerySchema }),
  async (req: AuthRequest, res) => {
    const query = req.query as unknown as z.infer<typeof reportsQuerySchema>;
    const result = await reportService.listReports(getCreatorId(req), query);
    res.json(result);
  },
);

router.get(
  '/spare-part-suggestions',
  authMiddleware,
  validate({ query: sparePartSuggestionsQuerySchema }),
  async (req: AuthRequest, res) => {
    getCreatorId(req);
    const { model } = req.query as unknown as z.infer<
      typeof sparePartSuggestionsQuerySchema
    >;
    res.json(await reportService.sparePartSuggestions(model));
  },
);

router.get(
  '/number-info',
  authMiddleware,
  validate({ query: reportNumberQuerySchema }),
  async (req: AuthRequest, res) => {
    getCreatorId(req);
    const { date, exclude } = req.query as unknown as z.infer<
      typeof reportNumberQuerySchema
    >;
    res.json(await reportService.reportNumberInfo(date, exclude));
  },
);

router.get(
  '/:id/summary',
  authMiddleware,
  validate({ params: uuidParamsSchema }),
  async (req: AuthRequest, res) => {
    res.json(
      await reportService.getSummary(
        await readerScope(req),
        req.params.id as string,
      ),
    );
  },
);

/** Журнал действий по заключению: владельцу и администратору. */
router.get(
  '/:id/events',
  authMiddleware,
  validate({ params: uuidParamsSchema }),
  async (req: AuthRequest, res) => {
    res.json(
      await reportService.listEvents(
        req.params.id as string,
        requireCreator(req),
      ),
    );
  },
);

router.get(
  '/:id',
  authMiddleware,
  validate({ params: uuidParamsSchema }),
  async (req: AuthRequest, res) => {
    const result = await reportService.getFullReport(
      await readerScope(req),
      req.params.id as string,
    );
    res.json(result);
  },
);

router.delete(
  '/:id',
  authMiddleware,
  workerOnly,
  validate({ params: uuidParamsSchema, body: deleteReportSchema }),
  async (req: AuthRequest, res) => {
    const { reason } = req.body as z.infer<typeof deleteReportSchema>;
    await reportService.deleteReport(
      req.params.id as string,
      getCreatorId(req),
      reason,
    );
    res.json({ message: 'Report deleted' });
  },
);

router.post(
  '/:id/finalize-and-generate',
  authMiddleware,
  workerOnly,
  docGenerationLimiter,
  validate({ params: uuidParamsSchema }),
  async (req: AuthRequest, res) => {
    const result = await reportService.finalizeAndGenerate(
      getCreatorId(req),
      req.params.id as string,
    );
    res.json(result);
  },
);

router.get(
  '/:id/download',
  authMiddleware,
  validate({ params: uuidParamsSchema }),
  async (req: AuthRequest, res) => {
    // Headers are set only after the document is rendered, so a 409/404 from
    // the service reaches errorHandler before any bytes are sent.
    // Скачивание администратором — проверка, а не выдача клиенту: отметку
    // «выдано» (и «Изменено после скачивания») ставит только работник.
    const me = requireCreator(req);
    const { buffer, filename } = await reportService.streamDownload(
      await readerScope(req),
      req.params.id as string,
      { markIssued: me.role !== 'admin', actorId: me.id },
    );
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).send(buffer);
  },
);

router.post(
  '/:id/photos',
  authMiddleware,
  workerOnly,
  validate({ params: uuidParamsSchema }),
  uploadPhotos,
  async (req: AuthRequest, res) => {
    const files = (req.files as Express.Multer.File[] | undefined) ?? [];
    const result = await reportService.uploadPhotos(
      getCreatorId(req),
      req.params.id as string,
      files,
    );
    res.json(result);
  },
);

router.delete(
  '/:id/photos/:photoId',
  authMiddleware,
  workerOnly,
  validate({ params: photoParamsSchema }),
  async (req: AuthRequest, res) => {
    const summary = await reportService.deletePhoto(
      getCreatorId(req),
      req.params.id as string,
      req.params.photoId as string,
    );
    res.json({ message: 'Photo deleted', summary });
  },
);

router.patch(
  '/:id/photos/:photoId',
  authMiddleware,
  workerOnly,
  validate({ params: photoParamsSchema, body: photoPatchSchema }),
  async (req: AuthRequest, res) => {
    const result = await reportService.patchPhoto(
      req.params.photoId as string,
      req.params.id as string,
      getCreatorId(req),
      req.body as z.infer<typeof photoPatchSchema>,
    );
    res.json(result);
  },
);

router.get(
  '/:id/photos',
  authMiddleware,
  validate({ params: uuidParamsSchema }),
  async (req: AuthRequest, res) => {
    const result = await reportService.listPhotos(
      await readerScope(req),
      req.params.id as string,
    );
    res.json(result);
  },
);

router.get(
  '/:id/photos/:photoId/file',
  authMiddleware,
  validate({ params: photoParamsSchema }),
  async (req: AuthRequest, res) => {
    const filePath = await reportService.getPhotoFile(
      await readerScope(req),
      req.params.id as string,
      req.params.photoId as string,
    );
    res.sendFile(filePath);
  },
);

export default router;
