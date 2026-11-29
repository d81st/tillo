import { Router } from 'express';
import { SEE } from './cafe.access.js';
import { asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { can, requirePerm } from '../../middleware/auth.js';
import { tableSchema } from './cafe.tables.schema.js';
import { listTables, createTable, updateTable } from './cafe.tables.service.js';

export const tablesRouter = Router();

tablesRouter.get(
  '/tables',
  requirePerm(...SEE, 'tables.manage'),
  asyncHandler(async (req, res) => {
    const all = can(req.user, 'tables.manage') && req.query.all === '1';
    res.json(await listTables(all));
  }),
);

tablesRouter.post(
  '/tables',
  requirePerm('tables.manage'),
  asyncHandler(async (req, res) => {
    const d = parseBody(tableSchema, req.body);
    res.status(201).json(await createTable(d, req.user!.id));
  }),
);

tablesRouter.put(
  '/tables/:id(\\d+)',
  requirePerm('tables.manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const d = parseBody(tableSchema, req.body);
    res.json(await updateTable(id, d));
  }),
);
