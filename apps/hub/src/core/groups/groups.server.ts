import { z } from 'zod';
import { fn } from '../../http/rpc.js';
import { HttpError } from '../../middleware/errors.js';
import { createGroupSchema, groupMemberSchema, groupSharesSchema, renameGroupSchema } from './groups.schema.js';
import { addToGroup, createGroup, dissolveGroup, listGroups, removeFromGroup, renameGroup, setShares } from './groups.service.js';

const id = z.number().int().positive();
const own = fn.meta({
  live: ['groups'],
  guard: (u) => {
    if (u.role !== 'owner') throw new HttpError(403, 'Группы бизнесов настраивает владелец', 'FORBIDDEN');
  },
});

/** Группы бизнесов (rpc.groups.*): собирает и разбирает только владелец своих бизнесов */
export const groupsFns = {
  list: own.route({ method: 'GET' }).handler(({ context }) => listGroups(context.user)),
  create: own.input(createGroupSchema).handler(({ input, context }) => createGroup(context.user, input)),
  rename: own.input(renameGroupSchema.extend({ id })).handler(({ input, context }) => renameGroup(context.user, input.id, input.name)),
  dissolve: own.input(z.object({ id })).handler(({ input, context }) => dissolveGroup(context.user, input.id)),
  add: own.input(groupMemberSchema.extend({ id })).handler(({ input, context }) => addToGroup(context.user, input.id, input.businessId)),
  remove: own.input(groupMemberSchema.extend({ id })).handler(({ input, context }) => removeFromGroup(context.user, input.id, input.businessId)),
  setShares: own.input(groupSharesSchema.extend({ id })).handler(({ input, context }) => setShares(context.user, input.id, input.shares)),
};
