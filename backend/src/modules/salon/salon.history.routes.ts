import express, { Router } from 'express';
import { HttpError, asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { requirePerm } from '../../middleware/auth.js';
import { colorNoteSchema } from './salon.history.schema.js';
import { addColorNote, addPhoto, clientHistory, hidePhoto, photoBytes } from './salon.history.service.js';

/** Краска и фото клиента. Смотрят все в салоне, пишет тот, кто ведёт визит. */
export const historyRouter = Router();

const write = requirePerm('visits.manage', 'visits.own', 'visits.pay');

historyRouter.get(
  '/customers/:id(\\d+)/history',
  asyncHandler(async (req, res) => {
    res.json(await clientHistory(parseId(req.params.id), req.user!));
  }),
);

historyRouter.post(
  '/customers/:id(\\d+)/colors',
  write,
  asyncHandler(async (req, res) => {
    res.status(201).json(await addColorNote(parseId(req.params.id), parseBody(colorNoteSchema, req.body), req.user!));
  }),
);

historyRouter.post(
  '/customers/:id(\\d+)/photos',
  write,
  express.raw({ type: 'image/jpeg', limit: '500kb' }),
  asyncHandler(async (req, res) => {
    if (!Buffer.isBuffer(req.body)) throw new HttpError(400, 'Пришлите фото JPEG', 'VALIDATION');
    const visitId = Number(req.query.visitId);
    res.status(201).json(await addPhoto(parseId(req.params.id), req.body, Number.isInteger(visitId) && visitId > 0 ? visitId : null, req.user!));
  }),
);

historyRouter.get(
  '/photos/:id(\\d+)',
  asyncHandler(async (req, res) => {
    const bytes = await photoBytes(parseId(req.params.id));
    res.set('Content-Type', 'image/jpeg');
    res.set('Cache-Control', 'private, max-age=3600');
    res.send(bytes);
  }),
);

historyRouter.post(
  '/photos/:id(\\d+)/hide',
  write,
  asyncHandler(async (req, res) => {
    res.json(await hidePhoto(parseId(req.params.id), req.user!));
  }),
);
