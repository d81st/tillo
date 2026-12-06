import { act, renderHook } from '@testing-library/react';
import { useForm } from 'react-hook-form';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  flushStoreSync,
  useDebouncedStoreSync,
} from '@/features/reports/hooks/useDebouncedStoreSync';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function setup(setter: (v: { a: string }) => void) {
  return renderHook(() => {
    const form = useForm<{ a: string }>({ defaultValues: { a: '' } });
    useDebouncedStoreSync(form.control, setter, 300);
    return form;
  });
}

describe('useDebouncedStoreSync', () => {
  it('flushStoreSync writes the pending value at once', () => {
    const setter = vi.fn();
    const { result } = setup(setter);
    act(() => result.current.setValue('a', 'typed'));
    act(() => flushStoreSync());
    expect(setter).toHaveBeenLastCalledWith({ a: 'typed' });
  });

  it('unmount drops pending values (an empty form shown before loading must not overwrite data)', () => {
    const setter = vi.fn();
    const { unmount } = setup(setter);
    unmount();
    act(() => vi.advanceTimersByTime(1000));
    expect(setter).not.toHaveBeenCalled();
  });
});
