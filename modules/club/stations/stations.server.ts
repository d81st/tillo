import { fn } from '@hub/kit';
import { bulkStationsSchema, saveStationSchema, stationIdSchema } from './stations.schema.js';
import { createStation, createStations, listStations, removeStation, updateStation } from './stations.service.js';

/**
 * Серверные функции точек клуба (учебник, глава 14): столы, приставки, VR. Список с живым состоянием видят все,
 * у кого включены «Точки»; заводит, меняет и убирает точки тот, у кого право stations.manage.
 */
const stations = fn.meta({ module: 'stations', live: ['stations'] });
const manage = stations.meta({ perms: ['stations.manage'] });

export const stationsFns = {
  /** Точки с идущей сессией, баром, предоплатой и простоем — зал, пульт, план, окна старта и брони */
  list: stations.route({ method: 'GET' }).handler(() => listStations()),
  /** Новая точка (без id) или изменение: тариф идущих сессий зафиксирован на старте — изменение затронет новые */
  save: manage
    .input(saveStationSchema)
    .handler(({ input: { id, ...s }, context }) => (id ? updateStation(id, s, context.user.id) : createStation(s, context.user.id))),
  /** Сразу несколько точек: «PS 1»…«PS 10»; занятые имена не дублируются — ответ называет их */
  createMany: manage.input(bulkStationsSchema).handler(({ input, context }) => createStations(input, context.user.id)),
  /** Убрать точку: с историей — выключить, без истории — удалить; с идущей сессией или бронями — нельзя */
  remove: manage.input(stationIdSchema).handler(({ input, context }) => removeStation(input.id, context.user.id)),
};
