"use client";

import type { z } from "zod";

/**
 * A value kept in localStorage, readable with useSyncExternalStore: the server and the
 * first client render see the fallback, then the stored value takes over, without a
 * hydration mismatch. Stored values are validated; a damaged one falls back.
 */
export type Store<T> = {
  get: () => T;
  getServer: () => T;
  set: (next: T | ((prev: T) => T)) => void;
  subscribe: (onChange: () => void) => () => void;
  reset: () => void;
};

export function createStore<T>(key: string, fallback: () => T, schema?: z.ZodType<T>): Store<T> {
  const initial = fallback();
  let value: T | undefined;
  const listeners = new Set<() => void>();

  const read = (): T => {
    if (typeof window === "undefined") return initial;
    try {
      const raw = window.localStorage.getItem(key);
      if (!raw) return initial;
      const data: unknown = JSON.parse(raw);
      if (!schema) return data as T;
      const parsed = schema.safeParse(data);
      return parsed.success ? parsed.data : initial;
    } catch {
      return initial;
    }
  };

  const emit = () => listeners.forEach((l) => l());

  return {
    get: () => (value ??= read()),
    getServer: () => initial,
    set(next) {
      const prev = value ?? read();
      value = typeof next === "function" ? (next as (p: T) => T)(prev) : next;
      try {
        window.localStorage.setItem(key, JSON.stringify(value));
      } catch {
        // Private mode or full storage: the session still works, it just won't be remembered.
      }
      emit();
    },
    subscribe(onChange) {
      listeners.add(onChange);
      const onStorage = (e: StorageEvent) => {
        if (e.key === key) {
          value = read();
          emit();
        }
      };
      window.addEventListener("storage", onStorage);
      return () => {
        listeners.delete(onChange);
        window.removeEventListener("storage", onStorage);
      };
    },
    reset() {
      value = fallback();
      try {
        window.localStorage.removeItem(key);
      } catch {}
      emit();
    },
  };
}
