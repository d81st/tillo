import { fn } from '../../http/rpc.js';
import { startSteps } from './start.steps.js';

/** Первые шаги нового бизнеса (rpc.start.*) — тому, кто его настраивает */
export const startFns = {
  steps: fn
    .meta({ perms: ['settings.manage'] })
    .route({ method: 'GET' })
    .handler(({ context }) => startSteps(context.user)),
};
