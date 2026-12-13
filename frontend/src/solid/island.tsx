import { lazy, Suspense, useLayoutEffect, useRef, useState, type ComponentType, type LazyExoticComponent } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import { createSignal, ErrorBoundary, type Component } from 'solid-js';
import { createComponent, render } from 'solid-js/web';
import { useAuth } from '../shared/auth';
import { usePageRefreshRegister, useSummaryIfAny, useSummaryRefreshIfAny } from '../shared/summary';
import { spinner, useConfirm, useToast } from '../shared/ui';
import type { PartLoader } from '../shared/screens';
import { ShellContext, type Shell, type ShellAuth, type ShellLocation } from './shell';

/**
 * «Остров»: страница на Solid внутри оболочки сайта на React (переход по разделам, docs/STACK_REVIEW.md, раздел 7).
 *
 * Оболочка остаётся прежней — меню, вход, маршруты, уведомления и подтверждения. Остров монтирует компонент Solid
 * в свой узел (display: contents — раскладка страницы та же, что у React) и передаёт ему оболочку через ShellContext:
 * вход и права, адрес и переходы, уведомления, подтверждения, обновление раздела и сводки. Всё, что меняется
 * (пользователь, адрес, свойства), приходит в Solid сигналами — страница обновляется сама, без перемонтирования.
 * Ошибка внутри страницы Solid уходит в ErrorBoundary оболочки, как у страницы на React.
 */
/** Одинаковы ли объекты по каждому полю (по ссылке) — вход, адрес и свойства между перерисовками оболочки */
function sameFields<T extends object>(a: T, b: T): boolean {
  if (a === b) return true;
  const ka = Object.keys(a) as Array<keyof T>;
  return ka.length === Object.keys(b).length && ka.every((k) => Object.is(a[k], b[k]));
}

// Одна ленивая часть на загрузчик: показ и скрытие вкладки не грузят её код заново
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPart = LazyExoticComponent<ComponentType<any>>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const reactParts = new Map<PartLoader<any>, AnyPart>();
const reactPartOf = <P extends object>(load: PartLoader<P>): AnyPart => {
  let C = reactParts.get(load);
  if (!C) reactParts.set(load, (C = lazy(load)));
  return C;
};

/** Компонент React для оболочки: страница Solid внутри острова */
export function islandOf<P extends object>(component: Component<P>, opts: { nested?: boolean } = {}): ComponentType<P> {
  const Page = (props: P) => <Island component={component} props={props} nested={opts.nested} />;
  Page.displayName = `Solid(${component.name || 'Page'})`;
  return Page;
}

/**
 * nested — часть на Solid внутри страницы на React (доска зала на пульте): обновлением раздела владеет страница,
 * остров его не трогает.
 */
export function Island<P extends object>({ component, props, nested }: { component: Component<P>; props: P; nested?: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const auth = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const toast = useToast();
  const confirm = useConfirm();
  // Страницы без входа (меню по QR) открываются без сводки бизнеса — тогда обновлять нечего
  const refreshSummary = useSummaryRefreshIfAny();
  const summary = useSummaryIfAny();
  const registerRefresh = usePageRefreshRegister();
  const [error, setError] = useState<unknown>(null);
  if (error) throw error;
  // Части на React внутри страницы Solid (shell.reactPart): рисуются порталом в узел, который дала страница
  const [parts, setParts] = useState<Array<{ id: number; host: HTMLElement; C: AnyPart; props: object }>>([]);
  const partSeq = useRef(0);

  const snapshot = (): ShellAuth => ({ user: auth.user, can: auth.can, canAny: auth.canAny, hasModule: auth.hasModule });
  const where = (): ShellLocation => ({ pathname: location.pathname, search: location.search, hash: location.hash, state: location.state });
  // Сигналы создаются один раз; дальше каждая перерисовка оболочки только обновляет их значения
  const [live] = useState(() => {
    // Оболочка перерисовывается часто (сводка, часы): сигнал меняется, только если значения правда другие —
    // иначе страница Solid зря пересчитывала бы разметку (и, например, теряла фокус на кнопке)
    const [authSig, setAuth] = createSignal(snapshot(), { equals: sameFields });
    const [locSig, setLoc] = createSignal(where(), { equals: sameFields });
    const [propsSig, setProps] = createSignal(props, { equals: sameFields });
    const [summarySig, setSummary] = createSignal(summary);
    return { authSig, setAuth, locSig, setLoc, propsSig, setProps, summarySig, setSummary, navigate: { current: navigate }, refreshSummary: { current: refreshSummary }, auth: { current: auth } };
  });
  useLayoutEffect(() => {
    live.setAuth(snapshot);
    live.setLoc(where);
    live.setProps(() => props);
    live.setSummary(() => summary);
    live.navigate.current = navigate;
    live.refreshSummary.current = refreshSummary;
    live.auth.current = auth;
  });

  useLayoutEffect(() => {
    const shell: Shell = {
      auth: live.authSig,
      location: live.locSig,
      summary: live.summarySig,
      navigate: (to, opts) => live.navigate.current(to, opts),
      toast,
      confirm,
      refreshSummary: () => live.refreshSummary.current(),
      // Как usePageRefresh у страниц на React: обновить раздел и сводку вместе
      setPageRefresh: (fn) => {
        if (!nested) registerRefresh(fn ? async () => { await Promise.all([fn(), live.refreshSummary.current()]); } : null);
      },
      switchBusiness: (businessId, to) => live.auth.current.switchBusiness(businessId, to),
      enterBusiness: (token, to) => live.auth.current.enterBusiness(token, to),
      logout: () => live.auth.current.logout(),
      reloadUser: () => live.auth.current.reloadUser(),
      reactPart: (node, load, props) => {
        const id = ++partSeq.current;
        setParts((p) => [...p, { id, host: node, C: reactPartOf(load), props }]);
        return {
          update: (next) => setParts((p) => p.map((x) => (x.id === id ? { ...x, props: next } : x))),
          remove: () => setParts((p) => p.filter((x) => x.id !== id)),
        };
      },
    };
    // Свойства — живые: чтение props.x внутри Solid читает сигнал
    const liveProps = new Proxy({} as P, {
      get: (_, k) => (live.propsSig() as Record<PropertyKey, unknown>)[k],
      has: (_, k) => k in live.propsSig(),
      ownKeys: () => Reflect.ownKeys(live.propsSig()),
      getOwnPropertyDescriptor: (_, k) => (k in live.propsSig() ? { enumerable: true, configurable: true, get: () => (live.propsSig() as Record<PropertyKey, unknown>)[k] } : undefined),
    });
    const dispose = render(
      () =>
        createComponent(ShellContext.Provider, {
          value: shell,
          get children() {
            return createComponent(ErrorBoundary, {
              fallback: (err: unknown) => {
                queueMicrotask(() => setError(err instanceof Error ? err : new Error(String(err))));
                return null;
              },
              get children() {
                return createComponent(component, liveProps);
              },
            });
          },
        }),
      host.current!,
    );
    return () => {
      dispose();
      if (!nested) registerRefresh(null);
    };
    // Компонент и службы оболочки постоянны на всё время жизни страницы
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [component]);

  return (
    <>
      <div ref={host} data-solid-island="" style={{ display: 'contents' }} />
      {parts.map((p) =>
        createPortal(
          <Suspense fallback={<div className="flex justify-center py-10"><span className={spinner} aria-label="Загрузка" /></div>}>
            <p.C {...p.props} />
          </Suspense>,
          p.host,
          String(p.id),
        ),
      )}
    </>
  );
}
