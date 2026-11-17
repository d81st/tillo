import { api } from '../../shared/api';

/** Запросы раздела к серверу (/api/school). Тип ответа задаёт экран: schoolApi.fn<Тип>(…) */

const q = (params: Record<string, string | undefined>) => {
  const s = new URLSearchParams(Object.entries(params).filter((e): e is [string, string] => !!e[1])).toString();
  return s ? `?${s}` : '';
};

export const summary = <T = unknown>(month?: string) => api<T>(`/api/school/summary${q({ month })}`);

export const listCourses = <T = unknown>() => api<T>('/api/school/courses');
export const saveCourse = <T = unknown>(id: number | null | undefined, body: unknown) =>
  api<T>(id ? `/api/school/courses/${id}` : '/api/school/courses', { method: id ? 'PUT' : 'POST', body });
export const archiveCourse = <T = unknown>(id: number, archived: boolean) => api<T>(`/api/school/courses/${id}/archive`, { method: 'POST', body: { archived } });

export const listGroups = <T = unknown>(archived = false) => api<T>(`/api/school/groups${archived ? '?archived=1' : ''}`);
export const saveGroup = <T = unknown>(id: number | null | undefined, body: unknown) =>
  api<T>(id ? `/api/school/groups/${id}` : '/api/school/groups', { method: id ? 'PUT' : 'POST', body });
export const archiveGroup = <T = unknown>(id: number, archived: boolean) => api<T>(`/api/school/groups/${id}/archive`, { method: 'POST', body: { archived } });
export const groupCard = <T = unknown>(id: number, month?: string) => api<T>(`/api/school/groups/${id}${q({ month })}`);
export const listTeachers = <T = unknown>() => api<T>('/api/school/teachers');

export const lessons = <T = unknown>(date?: string) => api<T>(`/api/school/lessons${q({ date })}`);
export const lessonSheet = <T = unknown>(groupId: number, date: string) => api<T>(`/api/school/groups/${groupId}/lesson${q({ date })}`);
export const markAttendance = <T = unknown>(groupId: number, body: unknown) => api<T>(`/api/school/groups/${groupId}/attendance`, { method: 'POST', body });
export const unmarkLesson = <T = unknown>(groupId: number, date: string) => api<T>(`/api/school/groups/${groupId}/attendance${q({ date })}`, { method: 'DELETE' });

export const listStudents = <T = unknown>(search = '') => api<T>(`/api/school/students${q({ q: search.trim() || undefined })}`);
export const studentCard = <T = unknown>(customerId: number) => api<T>(`/api/school/students/${customerId}`);
export const saveStudent = <T = unknown>(customerId: number, body: unknown) => api<T>(`/api/school/students/${customerId}`, { method: 'PUT', body });
export const enroll = <T = unknown>(body: unknown) => api<T>('/api/school/enrollments', { method: 'POST', body });
export const saveEnrollment = <T = unknown>(id: number, body: unknown) => api<T>(`/api/school/enrollments/${id}`, { method: 'PUT', body });
export const leave = <T = unknown>(id: number, leftOn: string) => api<T>(`/api/school/enrollments/${id}/leave`, { method: 'POST', body: { leftOn } });
export const pay = <T = unknown>(id: number, body: unknown) => api<T>(`/api/school/enrollments/${id}/pay`, { method: 'POST', body });
export const refund = <T = unknown>(id: number, body: unknown) => api<T>(`/api/school/enrollments/${id}/refund`, { method: 'POST', body });
export const saveCharge = <T = unknown>(id: number, body: unknown) => api<T>(`/api/school/charges/${id}`, { method: 'PUT', body });
export const debtors = <T = unknown>() => api<T>('/api/school/debtors');

export const settings = <T = unknown>() => api<T>('/api/school/settings');
export const saveSettings = <T = unknown>(body: unknown) => api<T>('/api/school/settings', { method: 'PUT', body });
