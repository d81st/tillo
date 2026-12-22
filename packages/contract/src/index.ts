/**
 * Договор формата между двумя программами, которые обновляются не вместе (сайт и установленная касса):
 * какие поля и каких типов одна присылает другой. Сами данные в договор не попадают — только форма.
 *
 * Как пользоваться:
 * - сторона, которая отвечает (сервер), записывает форму своих настоящих ответов (`shapeOf`, `mergeShape`) в файл
 *   договора, а в обычных проверках сверяет каждый ответ с записанным (`lostFields`): поле пропало или сменило тип —
 *   старые программы, которые на него опираются, сломаются;
 * - сторона, которая читает (клиент), в своих тестах сверяет с договором подставные ответы (`unknownFields`): если
 *   клиент ждёт поле, которого сервер не присылает, тест клиента падает, а не программа у пользователя.
 * Новые поля добавлять можно — договор их не запрещает.
 */

/** Форма значения: допустимые типы, поля объекта, форма элементов массива; optional — поле бывает не всегда */
export interface Shape {
  types: string[];
  fields?: Record<string, Shape>;
  items?: Shape;
  optional?: boolean;
}

/** Договор: для каждого вызова («POST /heartbeat») — форма ответа и, если записаны, форма и пример запроса */
export interface Contract {
  [call: string]: {
    /** Форма ответа сервера (записывает тест сервера) */
    response?: Shape;
    /** Форма запроса клиента и один настоящий пример (записывает тест клиента) — сервер должен его принимать */
    request?: Shape;
    requestExample?: unknown;
  };
}

const kind = (v: unknown): string => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);

/** Форма значения (поля и типы, без самих данных) */
export function shapeOf(value: unknown): Shape {
  const k = kind(value);
  if (k === 'array') {
    let items: Shape | undefined;
    for (const x of value as unknown[]) items = items ? mergeShape(items, shapeOf(x)) : shapeOf(x);
    return items ? { types: ['array'], items } : { types: ['array'] };
  }
  if (k === 'object') {
    const fields: Record<string, Shape> = {};
    for (const [key, v] of Object.entries(value as Record<string, unknown>)) if (v !== undefined) fields[key] = shapeOf(v);
    return { types: ['object'], fields };
  }
  return { types: [k] };
}

/** Общая форма двух ответов: типы — объединение, поле, которого нет в одном из них, — необязательное */
export function mergeShape(a: Shape, b: Shape): Shape {
  const out: Shape = { types: [...new Set([...a.types, ...b.types])].sort() };
  if (a.fields || b.fields) {
    out.fields = {};
    for (const key of [...new Set([...Object.keys(a.fields ?? {}), ...Object.keys(b.fields ?? {})])].sort()) {
      const x = a.fields?.[key];
      const y = b.fields?.[key];
      // Поле есть только в одном из объектов — бывает не всегда; у null-значения полей нет вовсе, это не «пропало»
      const bothObjects = a.types.includes('object') && b.types.includes('object');
      out.fields[key] = x && y ? mergeShape(x, y) : { ...(x ?? y)!, optional: bothObjects || (x ?? y)!.optional };
    }
  }
  if (a.items || b.items) out.items = a.items && b.items ? mergeShape(a.items, b.items) : (a.items ?? b.items);
  if (a.optional || b.optional) out.optional = true;
  return out;
}

/**
 * Что из договора пропало или сменило тип в настоящем ответе (проверка сервера). Пустой список — всё на месте.
 * Лишние поля ответа не мешают: их добавили позже, старые клиенты их просто не читают.
 */
export function lostFields(shape: Shape, value: unknown, path = 'ответ'): string[] {
  const k = kind(value);
  if (!shape.types.includes(k)) return [`${path}: было ${shape.types.join(' или ')}, стало ${k}`];
  const out: string[] = [];
  if (k === 'object' && shape.fields) {
    const v = value as Record<string, unknown>;
    for (const [key, s] of Object.entries(shape.fields)) {
      if (v[key] === undefined) {
        if (!s.optional) out.push(`${path}.${key}: поле пропало`);
        continue;
      }
      out.push(...lostFields(s, v[key], `${path}.${key}`));
    }
  }
  if (k === 'array' && shape.items) for (const x of value as unknown[]) out.push(...lostFields(shape.items, x, `${path}[]`));
  return [...new Set(out)];
}

/**
 * Что клиент ждёт, но сервер по договору не присылает (проверка подставного ответа в тестах клиента).
 * Пустой список — подставной ответ похож на настоящий.
 */
export function unknownFields(shape: Shape, value: unknown, path = 'ответ'): string[] {
  const k = kind(value);
  if (!shape.types.includes(k)) return [`${path}: сервер так не отвечает — ${k}, а у сервера ${shape.types.join(' или ')}`];
  const out: string[] = [];
  if (k === 'object') {
    for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined) continue;
      const s = shape.fields?.[key];
      if (!s) out.push(`${path}.${key}: такого поля сервер не присылает`);
      else out.push(...unknownFields(s, v, `${path}.${key}`));
    }
  }
  // Массив, который в записанных ответах был только пустым, — форма элементов неизвестна, сверять нечего
  if (k === 'array' && shape.items) for (const x of value as unknown[]) out.push(...unknownFields(shape.items, x, `${path}[]`));
  return [...new Set(out)];
}

/** Имя вызова в договоре: метод и путь без адреса запроса, номера — «:id» («POST /online-topups/:id/applied») */
export function callName(method: string, path: string): string {
  const p = path.split('?')[0].replace(/\/\d+(?=\/|$)/g, '/:id');
  return `${method.toUpperCase()} ${p}`;
}
