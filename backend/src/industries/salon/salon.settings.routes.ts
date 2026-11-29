import { Router } from 'express';
import { asyncHandler, parseBody } from '../../middleware/errors.js';
import { requirePerm } from '../../middleware/auth.js';
import { updateSalonSettingsSchema } from './salon.settings.schema.js';
import { getSalonSettings, updateSalonSettings } from './salon.settings.service.js';

export const settingsRouter = Router();

settingsRouter.get(
  '/settings',
  asyncHandler(async (_req, res) => {
    res.json(await getSalonSettings());
  }),
);

settingsRouter.put(
  '/settings',
  requirePerm('settings.manage', 'services.manage'),
  asyncHandler(async (req, res) => {
    const b = parseBody(
      updateSalonSettingsSchema,
      req.body,
    );
    res.json(await updateSalonSettings(b, req.user!));
  }),
);
