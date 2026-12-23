import { createEffect, createMemo, createSignal, on, onCleanup, Show } from 'solid-js';
import { loginPage } from '../../app/shell';
import { ApiError, errorMessage } from '../../shared/api';
import { applyBrand, brand } from '../../shared/brand.look';
import { rpc } from '../../shared/rpc';
import { useLocation, useNavigate } from '../../solid/shared/router';
import { Button, EmptyState, spinner } from '../../solid/shared/ui';
import LoginPage from '../auth/auth.login.page.solid';

/**
 * Страница бизнеса (`/b/<имя>`, учебник, глава 59): тот же вход, но с логотипом, цветом и приветствием бизнеса.
 * Знакомый адрес открывается сразу, с тем видом, что запомнило устройство; свежий придёт с сервера.
 */
export default function BrandLoginPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const slug = createMemo(() => decodeURIComponent(location().pathname.split('/')[2] ?? '').toLowerCase());
  const [problem, setProblem] = createSignal<{ missing: boolean; text: string } | null>(null);
  const known = () => (brand()?.slug === slug() ? brand() : null);
  let alive = true;
  onCleanup(() => (alive = false));

  const load = (s: string) => {
    setProblem(null);
    rpc.brand.page({ slug: s }).then(
      (b) => alive && s === slug() && applyBrand(b),
      (e) => {
        if (!alive || s !== slug()) return;
        const missing = e instanceof ApiError && (e.status === 404 || e.status === 400);
        // Адрес сменили или услугу отключили — запомненный вид больше не нужен
        if (missing && known()) applyBrand(null);
        // Нет связи, а вид уже запомнен — страница работает как есть
        if (missing || !known()) setProblem({ missing, text: errorMessage(e) });
      },
    );
  };
  createEffect(on(slug, load));
  createEffect(() => {
    const b = known();
    if (b) document.title = `${b.title || b.business} — вход`;
  });

  return (
    <Show
      when={known()}
      fallback={
        <div class={loginPage}>
          <Show when={problem()} fallback={<span class={spinner} style={{ width: '32px', height: '32px' }} aria-label="Загрузка" />}>
            {(p) => (
              <EmptyState
                icon={p().missing ? 'search' : 'refresh'}
                title={p().missing ? 'Такой страницы нет' : 'Страница не открылась'}
                text={p().missing ? 'Проверьте адрес или войдите на общей странице.' : p().text}
                action={
                  <Show when={p().missing} fallback={<Button onClick={() => load(slug())}>Повторить</Button>}>
                    <Button tone="primary" onClick={() => navigate('/login', { replace: true })}>
                      Обычный вход
                    </Button>
                  </Show>
                }
              />
            )}
          </Show>
        </div>
      }
    >
      {(b) => <LoginPage brand={b()} />}
    </Show>
  );
}
