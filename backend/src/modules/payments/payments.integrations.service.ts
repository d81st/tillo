import { asSystem, query } from '../../db/pool.js';
import { withTx, type Db } from '../../core/db.js';
import { audit } from '../../core/audit.js';
import { decryptSecrets, encryptSecrets, randomToken, secretsReady } from '../../core/secrets.js';
import { HttpError } from '../../middleware/errors.js';
import type { AuthUser } from '../../middleware/auth.js';
import { fiscalProvider, onlineProvider, providerCatalog } from './payments.providers.js';
import type { IntegrationSaveInput } from './payments.schema.js';
import type { IntegrationKind, IntegrationView, IntegrationsView, ProviderInfo } from './payments.types.js';

interface IntegrationRow {
  id: number;
  business_id: number;
  kind: IntegrationKind;
  provider: string;
  settings: Record<string, string>;
  secrets: string;
  hook_token: string;
  is_active: boolean;
  updated_at: Date;
}

export interface LoadedIntegration {
  businessId: number;
  kind: IntegrationKind;
  provider: string;
  settings: Record<string, string>;
  secrets: Record<string, string>;
  hookToken: string;
  isActive: boolean;
}

const COLS = 'id, business_id, kind, provider, settings, secrets, hook_token, is_active, updated_at';

/**
 * Тестовая онлайн-оплата «платит» без денег. Чтобы её не забыли включённой на работающей кассе (тогда кассир мог бы
 * «оплатить» гостю время или заказ сам), она работает сутки после сохранения — дальше выключается, продлить — сохранить ещё раз.
 */
export const TEST_ONLINE_HOURS = 24;
function testUntil(r: Pick<IntegrationRow, 'kind' | 'provider' | 'updated_at'>): Date | null {
  return r.kind === 'online' && onlineProvider(r.provider)?.test ? new Date(r.updated_at.getTime() + TEST_ONLINE_HOURS * 3_600_000) : null;
}
function activeNow(r: IntegrationRow): boolean {
  const until = testUntil(r);
  return r.is_active && (!until || until.getTime() > Date.now());
}

function loaded(r: IntegrationRow): LoadedIntegration {
  return { businessId: r.business_id, kind: r.kind, provider: r.provider, settings: r.settings ?? {}, secrets: decryptSecrets(r.secrets), hookToken: r.hook_token, isActive: activeNow(r) };
}

function providerOf(kind: IntegrationKind, id: string): ProviderInfo | null {
  return kind === 'online' ? onlineProvider(id) : fiscalProvider(id);
}

/** Подключение текущего бизнеса с расшифрованными ключами — только для работы сервера, наружу не отдаётся */
export async function loadIntegration(db: Db, kind: IntegrationKind): Promise<LoadedIntegration | null> {
  const { rows } = await db.query<IntegrationRow>(`SELECT ${COLS} FROM integrations WHERE business_id = app_business_id() AND kind = $1`, [kind]);
  return rows[0] ? loaded(rows[0]) : null;
}

/** Уведомление провайдера приходит без входа: бизнес — по токену в адресе */
export async function integrationByHook(token: string): Promise<LoadedIntegration | null> {
  const row = await asSystem(async () => (await query<IntegrationRow>(`SELECT ${COLS} FROM integrations WHERE hook_token = $1`, [token])).rows[0]);
  return row ? loaded(row) : null;
}

function view(r: IntegrationRow, origin: string): IntegrationView {
  const prov = providerOf(r.kind, r.provider);
  let stored: Record<string, string> = {};
  try {
    stored = decryptSecrets(r.secrets);
  } catch {
    // Ключ шифрования сменили — ключи провайдера придётся ввести заново, настройки при этом видны
  }
  const settings: Record<string, string> = {};
  const secretsSet: Record<string, boolean> = {};
  for (const f of prov?.fields ?? []) {
    if (f.secret) secretsSet[f.key] = !!stored[f.key];
    else settings[f.key] = r.settings?.[f.key] ?? '';
  }
  return {
    provider: r.provider,
    isActive: activeNow(r),
    testUntil: r.is_active ? (testUntil(r)?.toISOString() ?? null) : null,
    settings,
    secretsSet,
    hookUrl: r.kind === 'online' && !prov?.test ? `${origin}/api/public/pay/${r.provider}/hook/${r.hook_token}` : '',
    updatedAt: r.updated_at.toISOString(),
  };
}

export async function getIntegrations(origin: string): Promise<IntegrationsView> {
  const { rows } = await query<IntegrationRow>(`SELECT ${COLS} FROM integrations WHERE business_id = app_business_id()`);
  const of = (kind: IntegrationKind) => {
    const r = rows.find((x) => x.kind === kind);
    return r ? view(r, origin) : null;
  };
  return { secretsReady: secretsReady(), providers: providerCatalog(), online: of('online'), fiscal: of('fiscal') };
}

/** Поля с форматом: ИКПУ — ровно 17 цифр */
const FIELD_RULES: Record<string, { re: RegExp; message: string }> = {
  serviceIkpu: { re: /^\d{17}$/, message: 'ИКПУ — 17 цифр' },
  goodsIkpu: { re: /^\d{17}$/, message: 'ИКПУ — 17 цифр' },
};

export async function saveIntegration(kind: IntegrationKind, b: IntegrationSaveInput, user: AuthUser, origin: string): Promise<IntegrationView> {
  const prov = providerOf(kind, b.provider);
  if (!prov) throw new HttpError(400, 'Такого провайдера нет', 'VALIDATION', 'provider');
  return withTx(async (client) => {
    const old = (await client.query<IntegrationRow>(`SELECT ${COLS} FROM integrations WHERE business_id = app_business_id() AND kind = $1 FOR UPDATE`, [kind])).rows[0];
    // Ключи того же провайдера, которые не вводили заново, остаются прежними
    const kept = old && old.provider === b.provider ? decryptSecrets(old.secrets) : {};
    const settings: Record<string, string> = {};
    const secrets: Record<string, string> = {};
    for (const f of prov.fields) {
      if (f.secret) {
        const v = (b.secrets[f.key] ?? '').trim() || kept[f.key] || '';
        if (f.required && !v) throw new HttpError(400, `Введите «${f.label}»`, 'VALIDATION', `secrets.${f.key}`);
        if (v) secrets[f.key] = v;
      } else {
        const v = (b.settings[f.key] ?? '').trim();
        if (f.required && !v) throw new HttpError(400, `Заполните «${f.label}»`, 'VALIDATION', `settings.${f.key}`);
        const rule = FIELD_RULES[f.key];
        if (v && rule && !rule.re.test(v)) throw new HttpError(400, rule.message, 'VALIDATION', `settings.${f.key}`);
        settings[f.key] = v;
      }
    }
    const changed = Object.keys(b.secrets).filter((k) => (b.secrets[k] ?? '').trim() && prov.fields.some((f) => f.secret && f.key === k));
    // Заготовку провайдера можно заполнить заранее, но не включить
    const isActive = prov.ready && b.isActive;
    const enc = Object.keys(secrets).length ? encryptSecrets(secrets) : '';
    const { rows } = await client.query<IntegrationRow>(
      `INSERT INTO integrations (kind, provider, settings, secrets, hook_token, is_active, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (business_id, kind) DO UPDATE SET provider = EXCLUDED.provider, settings = EXCLUDED.settings, secrets = EXCLUDED.secrets,
         is_active = EXCLUDED.is_active, updated_by = EXCLUDED.updated_by, updated_at = now()
       RETURNING ${COLS}`,
      [kind, b.provider, JSON.stringify(settings), enc, randomToken(18), isActive, user.id],
    );
    // В журнал — что поменяли, но не сами ключи
    await audit(client, user.id, 'integration.save', 'integration', rows[0].id, old ? { provider: old.provider, isActive: old.is_active } : null, {
      kind,
      provider: b.provider,
      isActive,
      settings,
      secretsChanged: changed,
    });
    return view(rows[0], origin);
  });
}

export async function removeIntegration(kind: IntegrationKind, user: AuthUser): Promise<{ ok: true }> {
  return withTx(async (client) => {
    const { rows } = await client.query<{ id: number; provider: string }>(
      'DELETE FROM integrations WHERE business_id = app_business_id() AND kind = $1 RETURNING id, provider',
      [kind],
    );
    if (rows[0]) await audit(client, user.id, 'integration.remove', 'integration', rows[0].id, { kind, provider: rows[0].provider }, null);
    return { ok: true as const };
  });
}
