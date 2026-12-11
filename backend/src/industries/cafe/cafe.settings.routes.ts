import type { NativeRouter } from '../../http/native.js';
import { SEE } from './cafe.access.js';
import { parseBody } from '../../middleware/errors.js';
import { updateCafeSettingsSchema } from './cafe.settings.schema.js';
import { getCafeSettings, updateCafeSettings } from './cafe.settings.service.js';

export function settingsRoutes(r: NativeRouter) {
  r.get('/settings', { perms: [...SEE, 'tables.manage'] }, async () => getCafeSettings());
  r.put('/settings', { perms: ['settings.manage', 'tables.manage'] }, async (req) => updateCafeSettings(parseBody(updateCafeSettingsSchema, req.body), req.user!));
}
