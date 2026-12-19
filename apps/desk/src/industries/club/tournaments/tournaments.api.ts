import { api } from '../../../shared/api';
import type { Tournament, TournamentDetail } from './tournaments.types';

/** Запросы раздела «Турниры» к серверу. Изменения возвращают турнир целиком — экран просто перерисовывается */
const base = '/api/tournaments';

/** GET /api/tournaments — идущие сверху, потом прошедшие */
export const list = () => api<Tournament[]>(base);
/** GET /api/tournaments/{id} — турнир с участниками, сеткой и призами */
export const get = (id: number) => api<TournamentDetail>(`${base}/${id}`);
/** Создать (POST) или изменить (PUT) турнир */
export const save = (id: number | null, body: unknown) => (id ? api<TournamentDetail>(`${base}/${id}`, { method: 'PUT', body }) : api<TournamentDetail>(base, { method: 'POST', body }));
export const cancel = (id: number, body: unknown) => api<TournamentDetail>(`${base}/${id}/cancel`, { method: 'POST', body });
/** Записать участника (и сразу принять взнос, если передан fee) или изменить его */
export const saveTeam = (id: number, teamId: number | null, body: unknown) =>
  teamId ? api<TournamentDetail>(`${base}/${id}/teams/${teamId}`, { method: 'PUT', body }) : api<TournamentDetail>(`${base}/${id}/teams`, { method: 'POST', body });
export const withdraw = (id: number, teamId: number, body: unknown) => api<TournamentDetail>(`${base}/${id}/teams/${teamId}/withdraw`, { method: 'POST', body });
export const payFee = (id: number, teamId: number, body: unknown) => api<TournamentDetail>(`${base}/${id}/teams/${teamId}/fee`, { method: 'POST', body });
/** Закрыть запись и построить сетку */
export const start = (id: number, body: unknown) => api<TournamentDetail>(`${base}/${id}/start`, { method: 'POST', body });
export const saveResult = (id: number, matchId: number, body: unknown) => api<TournamentDetail>(`${base}/${id}/matches/${matchId}`, { method: 'PUT', body });
export const resetResult = (id: number, matchId: number) => api<TournamentDetail>(`${base}/${id}/matches/${matchId}/reset`, { method: 'POST', body: {} });
export const schedule = (id: number, matchId: number, body: unknown) => api<TournamentDetail>(`${base}/${id}/matches/${matchId}/schedule`, { method: 'PUT', body });
export const payPrize = (id: number, body: unknown) => api<TournamentDetail>(`${base}/${id}/prizes`, { method: 'POST', body });
