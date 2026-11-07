import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Button } from '../shared/ui/index';
import { Alert } from '@/components/ui/alert';

/**
 * Ошибка отрисовки не гасит всё приложение: вместо пустого экрана — сообщение и «Попробовать снова».
 * resetKey (например, адрес раздела) сбрасывает ошибку при переходе.
 */
export default class ErrorBoundary extends Component<{ children: ReactNode; resetKey?: string; full?: boolean }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[ui]', error, info.componentStack);
  }

  componentDidUpdate(prev: { resetKey?: string }) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className={this.props.full ? 'grid min-h-dvh place-items-center p-4' : 'py-4'}>
        <Alert variant="danger" className="flex max-w-[480px] flex-col gap-3">
          <div>
            <b>Экран не смог отрисоваться</b>
            <div className="mt-1 text-[14px] text-muted-foreground">Данные не потеряны. Попробуйте снова или обновите страницу.</div>
            <div className="mt-1 text-[12px] [overflow-wrap:anywhere] text-muted-foreground">{error.message}</div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button tone="secondary" size="sm" icon="refresh" onClick={() => this.setState({ error: null })}>
              Попробовать снова
            </Button>
            <Button tone="ghost" size="sm" onClick={() => window.location.reload()}>
              Обновить страницу
            </Button>
          </div>
        </Alert>
      </div>
    );
  }
}
