import assert from 'node:assert/strict';
import { base, pool, appPool, owner, admin, rpc, asApi, rpcFails, authFn, setModules, test, type RpcFailure } from './kit.js';

/** Безопасность и живые данные (последними: проверяют данные всех тестов выше) */
export default function securityTests() {
  test(460, 'безопасность новых разделов: чужой клуб, права, шаблоны в поиске, роли Supabase', async () => {
    const c2 = (await pool.query(`SELECT id FROM businesses WHERE id <> 1 ORDER BY id LIMIT 1`)).rows[0]?.id;
    assert.ok(c2, 'нужен второй клуб');
    const st2 = (await pool.query(`INSERT INTO stations (business_id, name, zone, hourly_rate, sort_order) VALUES ($1, 'Чужой стол', 'X', 1000, 1) RETURNING id`, [c2])).rows[0].id;
    const fl2 = (await pool.query(`INSERT INTO floors (business_id, name, width, height) VALUES ($1, 'Чужой этаж', 10, 10) RETURNING id`, [c2])).rows[0].id;
    const an2 = (await pool.query(`INSERT INTO announcements (business_id, text) VALUES ($1, 'Чужое объявление') RETURNING id`, [c2])).rows[0].id;

    // План зала: чужую точку не поставить; номер чужого этажа не переписывает его, а создаёт свой
    const before = await rpc(owner).club.plan.get();
    const floor = { key: String(fl2), name: 'Мой этаж', hint: '', w: 10, h: 10, rooms: [], items: [] };
    await assert.rejects(rpc(owner).club.plan.save({ floors: [floor], placements: [{ stationId: st2, floorKey: String(fl2), x: 1, y: 1, w: 2, h: 1, rot: 0 }] }), rpcFails(400));
    const saved = await rpc(owner).club.plan.save({ floors: [floor], placements: [] });
    assert.notEqual(saved.floors[0].id, fl2);
    const f2 = (await pool.query(`SELECT name, business_id FROM floors WHERE id = $1`, [fl2])).rows[0];
    assert.deepEqual([f2.name, f2.business_id], ['Чужой этаж', c2]);
    assert.equal((await pool.query(`SELECT floor_id FROM stations WHERE id = $1`, [st2])).rows[0].floor_id, null);
    await rpc(owner).club.plan.save({
      floors: before.floors.map((f) => ({ key: String(f.id), name: f.name, hint: f.hint, w: f.w, h: f.h, rooms: f.rooms, items: f.items })),
      placements: before.placements.map((p) => ({ stationId: p.stationId, floorKey: String(p.floorId), x: p.x, y: p.y, w: p.w, h: p.h, rot: p.rot })),
    });

    // Объявление чужого клуба не видно и не снимается
    assert.ok(!(await rpc().pult.announcements.list()).rows.some((a) => a.id === an2));
    await assert.rejects(rpc(owner).pult.announcements.remove({ id: an2 }), rpcFails(404));
    assert.equal((await pool.query(`SELECT deleted_at FROM announcements WHERE id = $1`, [an2])).rows[0].deleted_at, null);

    // «Только что»: долги клиентов (имя и сумма) — только тем, кто видит должников
    const me = await rpc().auth.me();
    assert.ok(!me.permissions.includes('debts.manage') && !me.permissions.includes('reports.view'), 'кассир без прав на долги');
    const opRows = (await rpc().reports.activity({ limit: 50 })).rows;
    assert.ok(!opRows.some((r: any) => r.kind === 'debt' || r.kind === 'repay'), 'кассир не видит долги в ленте');

    // «%» и «_» в старых поисках — обычные символы, а не «всё подряд»
    assert.equal((await rpc(owner).customers.list({ q: '%' })).length, 0);
    assert.equal((await rpc(owner).customers.list({ q: "_" })).length, 0);
    assert.equal((await rpc(owner).club.sessions.history({ q: '%%' })).rows.length, 0);
    assert.equal((await rpc(owner).audit.list({ q: '%' })).rows.length, 0);
    assert.equal((await rpc(owner).debts.debtors({ q: '%' })).rows.length, 0);
    // Очень длинный ввод обрезается и не ломает запрос
    assert.ok(Array.isArray(await rpc(owner).customers.list({ q: 'x'.repeat(5000) })));

    // Записка и чек-лист: лишние поля и чужие типы отклоняются, а не попадают в базу
    await assert.rejects(rpc().shifts.close({ cashActual: 0, checklist: 'drop table' as never }), rpcFails(400, 'VALIDATION', 'checklist'));
    await assert.rejects(rpc().shifts.close({ cashActual: 0, handoverNote: { $ne: 1 } as never }), rpcFails(400, 'VALIDATION', 'handoverNote'));

    // Публичные роли Supabase (если есть) не имеют доступа к таблицам — вторая стена после RLS
    const pub = await pool.query(
      `SELECT r.rolname, c.relname FROM pg_roles r CROSS JOIN pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE r.rolname IN ('anon', 'authenticated') AND n.nspname = 'public' AND c.relkind = 'r'
         AND has_table_privilege(r.oid, c.oid, 'SELECT')`,
    );
    assert.deepEqual(pub.rows, []);
    // Триггерные функции — с фиксированным search_path
    const fns = await pool.query(
      `SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.proname IN ('debts_guard', 'payments_guard', 'customers_guard', 'debt_ledger_immutable') AND p.proconfig IS NULL`,
    );
    assert.deepEqual(fns.rows, []);
  });
  test(920, 'родные маршруты Fastify отвечают как Express: заголовки, ETag и 304, ошибки тела, вход и права', async () => {
    const { NATIVE_ROUTES } = await import('../server.js');
    // Адресами остались только протоколы устройств и чужих серверов; общие заголовки, ETag и 304 — у всех ответов,
    // проверяем на читающей функции (её экран опрашивает так же, как раньше адреса)
    assert.ok(NATIVE_ROUTES.some(([p]) => p === '/api/devices'), 'подключение кассы — на родных маршрутах');
    const list = (extra: Record<string, string> = {}, auth = true) =>
      fetch(`${base}/rpc/products/list`, { method: 'POST', headers: { ...(auth ? headers : {}), 'Content-Type': 'application/json', ...extra }, body: '{"json":{}}' });
    const headers = { Authorization: `Bearer ${owner}` };
    const r1 = await list();
    assert.equal(r1.status, 200);
    for (const h of ['content-security-policy', 'permissions-policy', 'x-server-now', 'x-request-id']) assert.ok(r1.headers.get(h), h);
    assert.equal(r1.headers.get('cache-control'), 'no-store');
    assert.equal(r1.headers.get('content-type'), 'application/json; charset=utf-8');
    const tag = r1.headers.get('etag')!;
    assert.match(tag, /^W\/"/);
    // Как клиент: fetch с If-None-Match сам добавил бы Cache-Control: no-cache, и сервер ответил бы целиком
    const r2 = await list({ 'If-None-Match': tag, 'Cache-Control': 'max-age=0' });
    assert.equal(r2.status, 304);
    assert.equal(await r2.text(), '');
    // Тело — как express.json: битый JSON и не объект — 400, слишком большое — 413, пустое — пустой объект
    // (на адресе, который остаётся адресом: подключение кассы по коду)
    const put = (body: string, type = 'application/json') =>
      fetch(base + '/devices/pair', { method: 'POST', headers: { ...headers, 'Content-Type': type }, body }).then(async (r) => ({ status: r.status, data: await r.json() }));
    assert.deepEqual(await put('{bad'), { status: 400, data: { error: 'Неверный JSON' } });
    assert.deepEqual(await put('5'), { status: 400, data: { error: 'Неверный JSON' } });
    assert.deepEqual(await put(`{"a":"${'x'.repeat(210 * 1024)}"}`), { status: 413, data: { error: 'Слишком большой запрос' } });
    // Вход и права — те же проверки: без токена 401, без права 403
    assert.equal((await list({}, false)).status, 401);
    assert.equal((await asApi(rpc().users.list())).data.code, 'FORBIDDEN');
  });

  /**
   * Проверка безопасности А1: все адреса API собираются из самого приложения. Новый адрес без проверки входа или новая таблица без
   * защиты строк (RLS) роняют тест — оставить их незамеченными нельзя.
   */
  test(930, 'безопасность: каждый адрес API без входа отвечает 401, кроме явного списка открытых', async () => {
    const routes: Array<{ method: string; path: string }> = [];
    const native = (await import('../http/native.js')).listNativeRoutes((await import('../server.js')).NATIVE_ROUTES);
    for (const r of native) routes.push({ method: r.method, path: r.path });
    // Серверные функции (http/rpc.ts): POST /api/rpc/<модуль>/<функция>; открытая — только через openFn и сюда, в OPEN
    const { listProcedures } = await import('@tillo/rpc/server');
    for (const p of listProcedures((await import('../server-fns.js')).SERVER_FNS)) routes.push({ method: 'POST', path: `/api/rpc/${p.path.join('/')}` });
    const api = routes.filter((r) => r.path.startsWith('/api/'));
    assert.ok(api.length > 100, `найдено адресов: ${api.length}`);

    /** Открытые по замыслу (точные адреса): вход, регистрация, привязка устройств по коду, публичное меню и оплата по ссылке, Telegram. Новый открытый адрес — только осознанно, сюда */
    const OPEN = new Set([
      'GET /api/health/',
      'GET /api/health/db',
      'POST /api/rpc/auth/login',
      'POST /api/rpc/auth/loginCode',
      // rpc.auth.refresh тоже без токена, но без refresh-cookie отвечает 401 — в этот список не входит
      'POST /api/rpc/auth/logout',
      'POST /api/rpc/signup/info',
      'POST /api/rpc/signup/register',
      'POST /api/devices/pair',
      'POST /api/club-app/pair',
      'POST /api/telegram/webhook',
      'POST /api/rpc/cafe/menu/guest',
      'POST /api/rpc/brand/page',
      'GET /api/brand/:slug/:kind',
      'GET /api/v1/openapi.json',
      'GET /api/public/pay/test/:token(^[A-Za-z0-9_-]{20,40}$)',
      'POST /api/public/pay/test/:token(^[A-Za-z0-9_-]{20,40}$)/pay',
      'POST /api/public/pay/test/:token(^[A-Za-z0-9_-]{20,40}$)/decline',
      'POST /api/public/pay/:provider(^[A-Za-z]{2,20}$)/hook/:token(^[A-Za-z0-9_-]{20,64}$)',
    ]);
    const open: string[] = [];
    const bad: string[] = [];
    for (const r of api) {
      const path = r.path.replace(/:[A-Za-z]+(\([^)]*\))?/g, '1').replace(/\/\*$/, '/x');
      const res = await fetch(`http://127.0.0.1:${new URL(base).port}${path}`, { method: r.method, headers: { 'Content-Type': 'application/json' }, body: r.method === 'GET' ? undefined : '{}' });
      if (res.status === 401 || res.status === 403) continue;
      const label = `${r.method} ${r.path} → ${res.status}`;
      (OPEN.has(`${r.method} ${r.path}`) ? open : bad).push(label);
    }
    assert.deepEqual(bad, [], `адреса без проверки входа:\n${bad.join('\n')}`);
    assert.equal(open.length, OPEN.size, 'каждый открытый адрес из списка существует и отвечает без входа (лишние — убрать из списка)');
  });

  test(940, 'безопасность: у каждой таблицы с business_id включена и принудительна защита строк, а роль приложения видит только свой бизнес', async () => {
    const tables = (
      await pool.query<{ t: string; rls: boolean; forced: boolean; policies: string }>(
        `SELECT c.relname AS t, c.relrowsecurity AS rls, c.relforcerowsecurity AS forced,
                (SELECT count(*) FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = c.relname)::text AS policies
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relkind = 'r'
           AND EXISTS (SELECT 1 FROM information_schema.columns k WHERE k.table_schema = 'public' AND k.table_name = c.relname AND k.column_name = 'business_id')
         ORDER BY 1`,
      )
    ).rows;
    assert.ok(tables.length > 40, `таблиц с business_id: ${tables.length}`);
    const weak = tables.filter((x) => !x.rls || Number(x.policies) === 0).map((x) => x.t);
    assert.deepEqual(weak, [], `таблицы без защиты строк: ${weak.join(', ')}`);

    // Правила защиты действуют и на запись: у каждого правила «для всех действий» есть проверка новой строки (WITH CHECK)
    const noCheck = (await pool.query(`SELECT tablename FROM pg_policies WHERE schemaname = 'public' AND cmd = 'ALL' AND with_check IS NULL`)).rows.map((r) => r.tablename);
    assert.deepEqual(noCheck, [], `правила без проверки записи: ${noCheck.join(', ')}`);
    // Живая проверка записи: бизнес 1 не вставит строку от имени другого бизнеса и не изменит его строки
    const other = (await pool.query(`SELECT id FROM businesses WHERE id <> 1 ORDER BY id LIMIT 1`)).rows[0].id as number;
    const otherStation = (await pool.query(`INSERT INTO stations (business_id, name, zone, hourly_rate, sort_order) VALUES ($1, 'Чужой стол записи', 'X', 1000, 99) RETURNING id`, [other])).rows[0].id as number;
    const { withBusinessContext: inBusiness } = await import('../db/pool.js');
    await assert.rejects(
      inBusiness(1, () => appPool.query(`INSERT INTO stations (business_id, name, zone, hourly_rate, sort_order) VALUES ($1, 'Подсунутый', 'X', 1000, 1)`, [other])),
      /row-level security/,
    );
    const changed = await inBusiness(1, async () => (await appPool.query(`UPDATE stations SET name = 'Взломан' WHERE id = $1`, [otherStation])).rowCount);
    const removed = await inBusiness(1, async () => (await appPool.query(`DELETE FROM stations WHERE id = $1`, [otherStation])).rowCount);
    assert.deepEqual([changed, removed], [0, 0]);
    assert.equal((await pool.query(`SELECT name FROM stations WHERE id = $1`, [otherStation])).rows[0].name, 'Чужой стол записи');

    // Роль приложения в контексте бизнеса 1 видит ровно свои строки в каждой таблице (там, где у других бизнесов что-то есть)
    const { withBusinessContext } = await import('../db/pool.js');
    const leaks: string[] = [];
    for (const { t } of tables) {
      const all = Number((await pool.query(`SELECT count(*) AS n FROM "${t}" WHERE business_id <> 1`)).rows[0].n);
      if (!all) continue;
      const seen = await withBusinessContext(1, async () => Number((await appPool.query(`SELECT count(*) AS n FROM "${t}" WHERE business_id <> 1`)).rows[0].n));
      if (seen) leaks.push(`${t}: видно чужих строк ${seen}`);
    }
    assert.deepEqual(leaks, [], leaks.join('\n'));
  });
  test(950, 'безопасность: бизнес B не читает по номерам объекты бизнеса A ни по одному GET-адресу с номером', async () => {
    const gets: string[] = [];
    const native = (await import('../http/native.js')).listNativeRoutes((await import('../server.js')).NATIVE_ROUTES);
    for (const r of native) if (r.method === 'GET') gets.push(r.path);
    const byId = gets.filter((g) => g.startsWith('/api/') && /:[A-Za-z]*id\b/i.test(g) && !/\/public\//.test(g));
    // Серверные функции, которые читают по номеру: поле входа id или …Id (номер визита, клиента, проживания)
    const { listProcedures } = await import('@tillo/rpc/server');
    const idKey = (k: string) => k === 'id' || /Id$/.test(k);
    const fnsById = listProcedures((await import('../server-fns.js')).SERVER_FNS).filter((p) => p.read && !p.meta.open && p.inputKeys.some(idKey));
    assert.ok(byId.length + fnsById.length > 20, `адресов и функций с номером: ${byId.length} + ${fnsById.length}`);

    // Чужой бизнес B: свой владелец, те же включённые модули, что у бизнеса A
    const bId = (await pool.query(`SELECT id FROM businesses WHERE id <> 1 ORDER BY id LIMIT 1`)).rows[0]?.id;
    assert.ok(bId, 'нужен второй бизнес');
    const bcrypt = (await import('bcryptjs')).default;
    const alienUser = (await pool.query<{ username: string }>(`UPDATE users SET password_hash = $2, is_active = TRUE WHERE business_id = $1 AND role = 'owner' RETURNING username`, [bId, await bcrypt.hash('secret1', 4)])).rows[0].username;
    await pool.query(`UPDATE business_settings SET modules = (SELECT modules FROM business_settings WHERE business_id = 1) WHERE business_id = $1`, [bId]);
    await pool.query(`UPDATE businesses SET status = 'active' WHERE id = $1`, [bId]);
    const loginRes = await (await authFn('login', { username: alienUser, password: 'secret1' })).json();
    const alien = loginRes.token as string;
    assert.ok(alien, `владелец чужого бизнеса вошёл: ${JSON.stringify(loginRes)}`);

    const empty = (v: unknown) => v === null || (Array.isArray(v) ? v.length === 0 : typeof v === 'object' ? Object.keys(v as object).length === 0 : false);
    const get = async (path: string, token: string) => {
      const r = await fetch(`http://127.0.0.1:${new URL(base).port}${path}`, { headers: { Authorization: `Bearer ${token}` } });
      const text = await r.text();
      let json: unknown = null;
      try {
        json = JSON.parse(text);
      } catch {
        /* не JSON (файлы, документы) — сравниваем текстом */
      }
      return { status: r.status, json, text };
    };
    const leaks: string[] = [];
    const throttled: string[] = [];
    let compared = 0;
    for (const route of byId) {
      for (let id = 1; id <= 30; id++) {
        const path = route.replace(/:[A-Za-z]*id\b(\([^)]*\))?/gi, String(id)).replace(/:[A-Za-z]+(\([^)]*\))?/g, '1');
        if (/\/(download|file|raw|print|export)\b/.test(path)) continue;
        const a = await get(path, owner);
        if (a.status === 429) throttled.push(path);
        if (a.status !== 200) continue;
        if (!empty(a.json)) compared++;
        const b = await get(path, alien);
        if (b.status === 429) throttled.push(path);
        if (b.status === 200 && !empty(b.json) && b.text === a.text) leaks.push(path);
      }
    }
    // Те же проверки для функций: номер — в каждое поле-номер входа; ответ-файл сравнивается содержимым
    const callFn = async (path: string[], input: Record<string, number>, token: string) => {
      let fnc: any = rpc(token);
      for (const k of path) fnc = fnc[k];
      try {
        const out = await fnc(input);
        return { ok: true, text: out instanceof Blob ? await out.text() : JSON.stringify(out), out };
      } catch (e) {
        if ((e as RpcFailure).status === 429) throttled.push(path.join('.'));
        return { ok: false, text: '', out: null };
      }
    };
    for (const p of fnsById) {
      for (let id = 1; id <= 30; id++) {
        const input = Object.fromEntries(p.inputKeys.filter(idKey).map((k) => [k, id]));
        const a = await callFn(p.path, input, owner);
        if (!a.ok) continue;
        if (!empty(a.out) && a.text !== '') compared++;
        const b = await callFn(p.path, input, alien);
        if (b.ok && !empty(b.out) && b.text === a.text) leaks.push(`rpc.${p.path.join('.')}(${JSON.stringify(input)})`);
      }
    }
    assert.ok(compared > 30, `проверка не пустая: у владельца A найдено объектов — ${compared}`);
    assert.deepEqual(throttled, [], 'проверку не должен был остановить ограничитель запросов');
    assert.deepEqual([...new Set(leaks)], [], `чужой бизнес получил те же данные:\n${[...new Set(leaks)].join('\n')}`);
  });
  test(960, 'безопасность: матрица прав — роль без нужного права получает 403 на каждом адресе, а адреса без проверки права — в списке допустимых', async () => {
    const { ROLE_PRESETS } = await import('../core/lib/permissions.js');
    const { MODULES } = await import('../catalog/directions.js');
    const routes: Array<{ method: string; path: string; perms: string[] | null }> = [];
    const native = (await import('../http/native.js')).listNativeRoutes((await import('../server.js')).NATIVE_ROUTES);
    for (const r of native) routes.push({ method: r.method, path: r.path, perms: r.perms });
    const api = routes.filter((r) => r.path.startsWith('/api/'));

    // Все модули включены — иначе проверка права упрётся в «модуль выключен» раньше времени
    const oldModules = (await pool.query(`SELECT modules FROM business_settings WHERE business_id = 1`)).rows[0].modules as string[];
    await setModules([...MODULES]);
    const bcrypt = (await import('bcryptjs')).default;
    const hash = await bcrypt.hash('secret1', 4);
    try {
      const tokens: Record<string, string> = {};
      const perms: Record<string, string[]> = {};
      for (const role of Object.keys(ROLE_PRESETS).filter((r) => r !== 'superadmin' && r !== 'owner')) {
        await pool.query(`INSERT INTO users (business_id, username, password_hash, full_name, role) VALUES (1, $1, $2, $1, $3) ON CONFLICT DO NOTHING`, [`perm_${role}`, hash, role]);
        const res = await (await authFn('login', { username: `perm_${role}`, password: 'secret1' })).json();
        assert.ok(res.token, `роль ${role} вошла: ${JSON.stringify(res)}`);
        tokens[role] = res.token;
        perms[role] = (await rpc(res.token).auth.me()).permissions;
      }
      const port = new URL(base).port;
      const bad: string[] = [];
      let checked = 0;
      for (const r of api.filter((x) => x.perms)) {
        for (const [role, token] of Object.entries(tokens)) {
          const has = r.perms!.some((p) => perms[role].includes(p));
          if (has) continue;
          const path = r.path.replace(/:[A-Za-z]+(\([^)]*\))?/g, '1');
          const res = await fetch(`http://127.0.0.1:${port}${path}`, { method: r.method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: r.method === 'GET' ? undefined : '{}' });
          checked++;
          if (res.status !== 403) bad.push(`${role}: ${r.method} ${r.path} → ${res.status} (нужно одно из: ${r.perms!.join(', ')})`);
        }
      }
      // Те же проверки для серверных функций: права — в meta.perms; без права — 403 до проверки входа
      const { listProcedures } = await import('@tillo/rpc/server');
      for (const f of listProcedures<{ perms?: string[]; open?: boolean }>((await import('../server-fns.js')).SERVER_FNS)) {
        if (!f.meta.perms || f.meta.open) continue;
        for (const [role, token] of Object.entries(tokens)) {
          if (f.meta.perms.some((p) => perms[role].includes(p))) continue;
          let fnc: any = rpc(token);
          for (const k of f.path) fnc = fnc[k];
          const status = await fnc({}).then(() => 200, (e: RpcFailure) => e.status);
          checked++;
          if (status !== 403) bad.push(`${role}: rpc.${f.path.join('.')} → ${status} (нужно одно из: ${f.meta.perms.join(', ')})`);
        }
      }
      // Панель платформы — только суперадмину: даже владелец бизнеса получает 403 на каждом её адресе
      for (const r of api.filter((x) => x.path.startsWith('/api/platform'))) {
        const path = r.path.replace(/:[A-Za-z]+(\([^)]*\))?/g, '1');
        const res = await fetch(`http://127.0.0.1:${port}${path}`, { method: r.method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner}` }, body: r.method === 'GET' ? undefined : '{}' });
        checked++;
        if (res.status !== 403) bad.push(`owner: ${r.method} ${r.path} → ${res.status} (только суперадмин)`);
      }
      assert.ok(checked > 300, `проверок «роль × адрес»: ${checked}`);
      assert.deepEqual(bad, [], bad.join('\n'));

      // Себестоимость товаров видна только тем, кто ведёт товары и отчёты: у роли без этих прав — нули
      const cost = (rows: Array<{ costPrice: number }>) => rows.map((p) => p.costPrice);
      assert.ok(cost(await rpc(owner).products.list()).some((c) => c > 0), 'владелец видит себестоимость');
      for (const role of Object.keys(tokens)) {
        const seen = cost(await rpc(tokens[role]).products.list());
        const sees = perms[role].some((p) => ['bar.manage', 'reports.view', 'shop.manage'].includes(p));
        assert.equal(seen.some((c) => c > 0), sees, `роль ${role}: себестоимость ${sees ? 'видна' : 'скрыта'}`);
        // Быстрые товары кассы — то же правило (раньше отдавали себестоимость всем)
        if (!sees) assert.ok(cost(await rpc(tokens[role]).products.top({ limit: 24 })).every((c) => c === 0), `роль ${role}: в быстрых товарах себестоимость скрыта`);
      }

      // Адреса, где вход есть, а права на действие не требуется: список — для разбора и осознанных исключений
      const open = api.filter((r) => !r.perms && !/^\/api\/(public|signup|devices\/pair|club-app\/pair|telegram\/webhook|auth\/(login|logout))/.test(r.path) && !/^\/api\/health/.test(r.path));
      console.log(`# адресов без проверки права (только вход): ${open.length}\n${open.map((r) => `# ${r.method} ${r.path}`).join('\n')}`);
    } finally {
      await setModules(oldModules);
    }
  });
  test(980, 'живые данные: поток /api/live — событие после успешного изменения, ошибка — без события, досылка после обрыва', async () => {
    type Frame = { event: string; id?: string; data?: { topics?: string[] } };
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const until = async (cond: () => boolean, what: string, ms = 3000) => {
      const t0 = Date.now();
      while (!cond()) {
        if (Date.now() - t0 > ms) throw new Error(`не дождались: ${what}`);
        await sleep(20);
      }
    };
    const openLive = async (token: string, lastId?: string) => {
      const ac = new AbortController();
      const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
      if (lastId) headers['Last-Event-ID'] = lastId;
      const res = await fetch(base + '/live', { headers, signal: ac.signal });
      const frames: Frame[] = [];
      if (res.ok) {
        void (async () => {
          const reader = res.body!.getReader();
          const dec = new TextDecoder();
          let buf = '';
          try {
            for (;;) {
              const { value, done } = await reader.read();
              if (done) break;
              buf += dec.decode(value, { stream: true });
              let i: number;
              while ((i = buf.indexOf('\n\n')) >= 0) {
                const block = buf.slice(0, i);
                buf = buf.slice(i + 2);
                const f: Frame = { event: 'message' };
                let any = false;
                for (const line of block.split('\n')) {
                  if (!line || line.startsWith(':')) continue;
                  const at = line.indexOf(':');
                  const [k, v] = [line.slice(0, at), line.slice(at + 1).replace(/^ /, '')];
                  if (k === 'event') f.event = v;
                  if (k === 'id') f.id = v;
                  if (k === 'data') f.data = JSON.parse(v);
                  any = true;
                }
                if (any) frames.push(f);
              }
            }
          } catch {
            /* закрыли сами */
          }
        })();
      }
      return { res, frames, close: () => ac.abort() };
    };

    // Без входа — 401, как у всех адресов
    const anon = await fetch(base + '/live');
    assert.equal(anon.status, 401);

    const a = await openLive(admin);
    assert.equal(a.res.status, 200);
    assert.match(a.res.headers.get('content-type') ?? '', /^text\/event-stream/);
    // Поток не сжимается и не копится в буфере (сжатие видит no-transform)
    assert.equal(a.res.headers.get('content-encoding'), null);
    assert.match(a.res.headers.get('cache-control') ?? '', /no-transform/);

    // Ошибка проверки (400) — событий нет
    assert.equal((await asApi(rpc(admin).products.save({ name: '' } as never))).status, 400);
    await sleep(400);
    assert.equal(a.frames.length, 0, 'неуспешный запрос не сообщает экранам');

    // Успешное создание — тема модуля адреса
    const prod = await rpc(admin).products.save({ name: 'Живой товар', price: 7000 });
    await until(() => a.frames.length === 1, 'событие о товаре');
    assert.equal(a.frames[0].event, 'change');
    assert.ok(a.frames[0].data!.topics!.includes('products'), JSON.stringify(a.frames[0]));
    const firstId = a.frames[0].id!;
    assert.match(firstId, /^[0-9a-f]{8}\.\d+$/);

    // Смена цены пишется в журнал действий — тема audit; второй экран того же бизнеса тоже получает
    const b = await openLive(owner);
    const full = (await rpc(admin).products.list()).find((x: { id: number }) => x.id === prod.id);
    await rpc(admin).products.save({ ...(full as any), id: prod.id, price: 7500 });
    await until(() => a.frames.length === 2 && b.frames.length === 1, 'событие о смене цены');
    assert.deepEqual(a.frames[1].data!.topics, ['audit', 'products']);
    assert.deepEqual(b.frames[0], a.frames[1]);

    // Обрыв: пока экрана нет, прошло изменение — при подключении с последним номером оно досылается
    a.close();
    await rpc(admin).products.save({ name: 'Без экрана', price: 1000 });
    await sleep(400);
    const again = await openLive(admin, firstId);
    await until(() => again.frames.length === 2 && b.frames.length === 2, 'досылка пропущенного');
    assert.deepEqual(again.frames.map((f) => f.id), b.frames.map((f) => f.id));
    // Номер с другого запуска сервера — reset: экран перечитывает всё
    const stale = await openLive(admin, '00000000.5');
    await until(() => stale.frames.length === 1, 'reset');
    assert.equal(stale.frames[0].event, 'reset');

    // Чтение (GET) событий не порождает
    const before = b.frames.length;
    await rpc(admin).products.list();
    await sleep(400);
    assert.equal(b.frames.length, before);

    // Модуль пишет расход другого модуля (аванс из «Зарплаты») — экраны «Расходов» тоже узнают; отмена — тоже
    const opId = (await pool.query(`SELECT id FROM users WHERE username = 'op'`)).rows[0].id;
    const month = new Date().toISOString().slice(0, 7);
    const adv = await rpc(owner).payroll.addEntry({ userId: opId, month, kind: 'advance', amount: 1000, method: 'card' });
    await until(() => b.frames.length === before + 1, 'событие об авансе');
    assert.ok(b.frames[before].data!.topics!.includes('payroll') && b.frames[before].data!.topics!.includes('expenses'), JSON.stringify(b.frames[before]));
    await rpc(owner).payroll.voidEntry({ id: adv.id });
    await until(() => b.frames.length === before + 2, 'событие об отмене аванса');
    assert.ok(b.frames[before + 1].data!.topics!.includes('expenses'), JSON.stringify(b.frames[before + 1]));

    for (const s of [b, again, stale]) s.close();
  });
}
