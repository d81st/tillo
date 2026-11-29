import { Router } from 'express';
import { SEE } from './cafe.access.js';
import { asyncHandler, parseBody } from '../../middleware/errors.js';
import { requirePerm } from '../../middleware/auth.js';
import { updateCafeSettingsSchema } from './cafe.settings.schema.js';
import { getCafeSettings, updateCafeSettings } from './cafe.settings.service.js';

export const settingsRouter = Router();

settingsRouter.get(
  '/settings',
  requirePerm(...SEE, 'tables.manage'),
  asyncHandler(async (_req, res) => {
    res.json(await getCafeSettings());
  }),
);

settingsRouter.put(
  '/settings',
  requirePerm('settings.manage', 'tables.manage'),
  asyncHandler(async (req, res) => {
    const b = parseBody(updateCafeSettingsSchema, req.body);
    res.json(await updateCafeSettings(b, req.user!));
  }),
);
