import type { paths } from './tillo.gen.d.ts';

/**
 * Связь с ядром Tillo. Типы входа и ответа — из описания API (npm run types): опечатка в поле не соберётся.
 * Ключ знает только этот сервер, в браузер он не попадает.
 */

export type Fn = Exclude<keyof paths, '/me'>;
type Post<P extends Fn> = paths[P]['post'];
export type In<P extends Fn> = Post<P> extends { requestBody: { content: { 'application/json': infer B } } } ? B : Record<string, never>;
export type Out<P extends Fn> = Post<P> extends { responses: { 200: { content: { 'application/json': infer R } } } } ? R : never;

/** Отказ ядра. message написан для сотрудника — в нём бывает имя другого клиента, гостю его не показывать */
export class Refusal extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export interface Who {
  /** Вход сотрудника; нет — работаем от имени «Сайта» */
  session?: string;
  /** Одно действие — один ключ: повтор после обрыва связи не проведёт оплату дважды */
  once?: string;
}

export function tillo(url: string, key: string) {
  return async <P extends Fn>(fn: P, input: In<P>, who: Who = {}): Promise<Out<P>> => {
    let res: Response;
    try {
      res = await fetch(`${url}/api/v1${fn}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${key}`,
          ...(who.session ? { 'x-tillo-session': who.session } : {}),
          ...(who.once ? { 'idempotency-key': who.once } : {}),
        },
        body: JSON.stringify(input),
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new Refusal(503, 'NO_LINK', 'Нет связи с кассой. Попробуйте ещё раз');
    }
    const data = (await res.json().catch(() => null)) as unknown;
    if (!res.ok) {
      const e = (data ?? {}) as { error?: string; code?: string };
      throw new Refusal(res.status, e.code ?? 'ERROR', e.error ?? 'Ошибка сервера');
    }
    return data as Out<P>;
  };
}
export type Tillo = ReturnType<typeof tillo>;
