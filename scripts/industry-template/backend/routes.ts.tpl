import { Router } from 'express';
import { requireModule } from '../../core/lib/modules.js';
import { asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { authRequired, requirePerm } from '../../middleware/auth.js';
import { itemSchema, listQuery, payItemSchema, statusSchema } from './__KEY__.schema.js';
import { create__PASCAL__, list__PASCAL__, pay__PASCAL__, setStatus__PASCAL__, update__PASCAL__ } from './__KEY__.service.js';

/** __LABEL__: записи ведут те, у кого право «__KEY__.manage», деньги принимают с правом «__KEY__.pay» */
export const __KEY__Router = Router();
__KEY__Router.use(authRequired, requireModule('__KEY__'));

const VIEW = ['__KEY__.manage', '__KEY__.pay', 'reports.view'] as const;

__KEY__Router.get('/items', requirePerm(...VIEW), asyncHandler(async (req, res) => res.json(await list__PASCAL__(parseBody(listQuery, req.query)))));
__KEY__Router.post('/items', requirePerm('__KEY__.manage'), asyncHandler(async (req, res) => res.status(201).json(await create__PASCAL__(parseBody(itemSchema, req.body), req.user!))));
__KEY__Router.put('/items/:id(\\d+)', requirePerm('__KEY__.manage'), asyncHandler(async (req, res) => res.json(await update__PASCAL__(parseId(req.params.id), parseBody(itemSchema, req.body), req.user!))));
__KEY__Router.post('/items/:id(\\d+)/status', requirePerm('__KEY__.manage'), asyncHandler(async (req, res) => res.json(await setStatus__PASCAL__(parseId(req.params.id), parseBody(statusSchema, req.body).status, req.user!))));
__KEY__Router.post('/items/:id(\\d+)/pay', requirePerm('__KEY__.pay'), asyncHandler(async (req, res) => res.json(await pay__PASCAL__(parseId(req.params.id), parseBody(payItemSchema, req.body), req.user!))));
