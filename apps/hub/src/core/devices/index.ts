export { devicesRoutes } from './devices.routes.js';
export { devicesFns } from './devices.server.js';
/** Вход сотрудника: привязка к устройству кассы и правило «только с касс» */
export { assertDevicePolicy, deviceById, memberOnDevice, resolveDevice, touchDevice } from './devices.service.js';
export type { DeviceRef } from './devices.types.js';
