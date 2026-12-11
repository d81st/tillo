import type { NativeRouter } from '../../http/native.js';
import { parseBody } from '../../middleware/errors.js';
import { updateSalonSettingsSchema } from './salon.settings.schema.js';
import { getSalonSettings, updateSalonSettings } from './salon.settings.service.js';

export function settingsRoutes(r: NativeRouter) {
  r.get('/settings', {}, async () => getSalonSettings());
  r.put('/settings', { perms: ['settings.manage', 'services.manage'] }, async (req) => updateSalonSettings(parseBody(updateSalonSettingsSchema, req.body), req.user!));
}
