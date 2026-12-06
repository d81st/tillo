import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../common/middleware/validate.js';
import { authMiddleware } from '../auth/index.js';
import { CAR_CLASSES } from '../reports/reports.valuation.js';
import { normColumnFor } from './normColumn.js';
import { normKind } from './normKind.js';
import {
  defaultMaterials,
  NORM_COLUMN_LABELS,
  NORM_COLUMNS,
  type NormColumn,
  normsBook,
  normTitleUz,
  tqyTable,
  vehicleParts,
} from './referenceData.js';

const router = Router();

/**
 * Справочники меняются только с обновлением сайта. Браузер хранит копию и
 * каждый раз сверяется по ETag: неизменённый справочник отвечает 304 без тела
 * (сборник норм — около 500 КБ). `private` — только браузер сотрудника, не прокси.
 */
router.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'private, no-cache');
  next();
});

/** Нормы колонки сборника, уже переведённые и размеченные: считаются один раз. */
type NormItem = {
  n: number;
  section: string;
  group: string;
  part: string;
  operation: string;
  kind: ReturnType<typeof normKind>;
  title_uz: string;
  hours: number;
};

const normItemsByColumn = new Map<NormColumn, NormItem[]>();

function normItems(column: NormColumn): NormItem[] {
  let items = normItemsByColumn.get(column);
  if (!items) {
    items = normsBook()
      .norms.filter((n) => n.hours[column] !== undefined)
      .map(({ n, section, group, part, operation, hours }) => ({
        n,
        section,
        group,
        part,
        operation,
        kind: normKind({ n, group, part, operation }),
        title_uz: normTitleUz({ n, part, operation }),
        hours: hours[column] as number,
      }));
    normItemsByColumn.set(column, items);
  }
  return items;
}

const normsQuerySchema = z.object({
  model: z.string().trim().max(100).optional(),
  carClass: z.enum(CAR_CLASSES).optional(),
  // Колонка, выбранная экспертом вручную, вместо подобранной по модели.
  column: z.enum(NORM_COLUMNS).optional(),
});

/**
 * Нормы времени для модели: своя колонка сборника, колонка аналога по классу
 * или колонка, выбранная вручную (`column`). `suggested` — подобранная
 * автоматически, чтобы форма могла показать «по модели: …».
 */
router.get(
  '/norms',
  authMiddleware,
  validate({ query: normsQuerySchema }),
  (req, res) => {
    const { model, carClass, column } = req.query as z.infer<
      typeof normsQuerySchema
    >;
    const suggested = normColumnFor(model, carClass);
    const choice = column
      ? {
          column,
          label: NORM_COLUMN_LABELS[column],
          byAnalog: false,
          manual: true,
        }
      : suggested && { ...suggested, manual: false };
    if (!choice) {
      res.json({
        column: null,
        label: null,
        byAnalog: false,
        manual: false,
        suggested: null,
        source: normsBook().source,
        items: [],
      });
      return;
    }
    res.json({
      ...choice,
      suggested,
      source: normsBook().source,
      items: normItems(choice.column),
    });
  },
);

router.get('/materials', authMiddleware, (_req, res) => {
  res.json(defaultMaterials());
});

/** Части автомобиля и виды повреждений для акта осмотра. */
router.get('/vehicle-parts', authMiddleware, (_req, res) => {
  res.json(vehicleParts());
});

router.get('/tqy', authMiddleware, (_req, res) => {
  res.json(tqyTable());
});

export default router;
