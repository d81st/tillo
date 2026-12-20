import { z } from 'zod';
import { fn } from '../../http/rpc.js';
import { HttpError } from '../../middleware/errors.js';
import { isoDates } from '../lib/iso.js';
import { passwordSchema, activeSchema, attachAdminSchema, baseSchema, createSchema } from './users.schema.js';
import { listStaff, createStaff, updateStaff, resetStaffPassword, setStaffActive, attachableAdmins, attachAdmin } from './users.service.js';

const id = z.number().int().positive();
const staff = fn.meta({ perms: ['staff.manage'], live: ['users'] });

/** Сотрудники бизнеса (rpc.users.*) — у того, кто ведёт персонал */
export const usersFns = {
  list: staff.route({ method: 'GET' }).handler(async () => isoDates(await listStaff())),
  create: staff.input(createSchema).handler(({ input, context }) => createStaff(input, context.user)),
  update: staff
    .input(baseSchema.extend({ id }))
    .handler(({ input: { id: userId, ...d }, context }) => updateStaff(userId, d, context.user)),
  password: staff
    .input(passwordSchema.extend({ id }))
    .handler(({ input, context }) => resetStaffPassword(input.id, input.newPassword, context.user)),
  setActive: staff.input(activeSchema.extend({ id })).handler(({ input, context }) => {
    if (input.id === context.user.id) throw new HttpError(400, 'Нельзя отключить самого себя');
    return setStaffActive(input.id, input.isActive, context.user);
  }),
  /** Администраторы других бизнесов владельца — их можно добавить сюда тем же входом */
  attachableAdmins: staff.route({ method: 'GET' }).handler(({ context }) => attachableAdmins(context.user)),
  attachAdmin: staff
    .meta({
      guard: (u) => {
        if (u.role !== 'owner') throw new HttpError(403, 'Администратора из другого бизнеса добавляет владелец', 'FORBIDDEN');
      },
    })
    .input(attachAdminSchema)
    .handler(({ input, context }) => attachAdmin(context.user, input.accountId)),
};
