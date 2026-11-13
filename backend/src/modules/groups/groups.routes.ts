import { Router } from 'express';
import { HttpError, asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { authRequired } from '../../middleware/auth.js';
import { createGroupSchema, groupMemberSchema, groupSharesSchema, renameGroupSchema } from './groups.schema.js';
import { addToGroup, createGroup, dissolveGroup, listGroups, removeFromGroup, renameGroup, setShares } from './groups.service.js';

/** Группы бизнесов: собирает и разбирает только владелец (своих бизнесов) */
export const groupsRouter = Router();
groupsRouter.use(authRequired, (req, _res, next) => {
  if (req.user!.role !== 'owner') {
    next(new HttpError(403, 'Группы бизнесов настраивает владелец', 'FORBIDDEN'));
    return;
  }
  next();
});

groupsRouter.get('/', asyncHandler(async (req, res) => res.json(await listGroups(req.user!))));
groupsRouter.post('/', asyncHandler(async (req, res) => res.status(201).json(await createGroup(req.user!, parseBody(createGroupSchema, req.body)))));
groupsRouter.put('/:id(\\d+)', asyncHandler(async (req, res) => res.json(await renameGroup(req.user!, parseId(req.params.id), parseBody(renameGroupSchema, req.body).name))));
groupsRouter.delete('/:id(\\d+)', asyncHandler(async (req, res) => res.json(await dissolveGroup(req.user!, parseId(req.params.id)))));
groupsRouter.post('/:id(\\d+)/businesses', asyncHandler(async (req, res) => res.json(await addToGroup(req.user!, parseId(req.params.id), parseBody(groupMemberSchema, req.body).businessId))));
groupsRouter.delete('/:id(\\d+)/businesses/:businessId(\\d+)', asyncHandler(async (req, res) => res.json(await removeFromGroup(req.user!, parseId(req.params.id), parseId(req.params.businessId)))));
groupsRouter.put('/:id(\\d+)/shares', asyncHandler(async (req, res) => res.json(await setShares(req.user!, parseId(req.params.id), parseBody(groupSharesSchema, req.body).shares))));
