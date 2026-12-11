import type { NativeRouter } from '../../http/native.js';
import { SEE } from './cafe.access.js';
import { parseBody, parseId } from '../../middleware/errors.js';
import { can } from '../../middleware/auth.js';
import { tableSchema } from './cafe.tables.schema.js';
import { listTables, createTable, updateTable } from './cafe.tables.service.js';

export function tablesRoutes(r: NativeRouter) {
  r.get('/tables', { perms: [...SEE, 'tables.manage'] }, async (req) => {
    const all = can(req.user, 'tables.manage') && (req.query as Record<string, unknown>).all === '1';
    return listTables(all);
  });
  r.post('/tables', { perms: ['tables.manage'] }, async (req, reply) => {
    const d = parseBody(tableSchema, req.body);
    reply.code(201);
    return createTable(d, req.user!.id);
  });
  r.put('/tables/:id(^\\d+$)', { perms: ['tables.manage'] }, async (req) => {
    const id = parseId((req.params as { id: string }).id);
    return updateTable(id, parseBody(tableSchema, req.body));
  });
}
