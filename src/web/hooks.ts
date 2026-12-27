import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import * as Api from "../shared/api";
import { ApiError, get, sentence } from "./api";

/** Runs `tick` at once and then every `everyMs`, never twice at a time, and pauses in a hidden tab. */
export function usePolling(tick: () => Promise<void>, everyMs: number | null): void {
  const latest = useRef(tick);
  latest.current = tick;
  useEffect(() => {
    if (everyMs === null) return;
    let timer = 0;
    let over = false;
    const run = async (): Promise<void> => {
      if (!document.hidden) await latest.current();
      if (!over) timer = window.setTimeout(() => void run(), everyMs);
    };
    const wake = (): void => {
      if (document.hidden) return;
      clearTimeout(timer);
      void run();
    };
    void run();
    document.addEventListener("visibilitychange", wake);
    return () => {
      over = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [everyMs]);
}

/** Re-renders often enough for countdowns and moving cars while `active`. */
export function useClock(active: boolean, everyMs = 250): number {
  const [now, set] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => set(Date.now()), everyMs);
    return () => clearInterval(t);
  }, [active, everyMs]);
  return now;
}

export interface Loaded<T> {
  data: T | null;
  error: string;
  reload: () => Promise<void>;
  set: (data: T) => void;
}
export function useLoaded<T>(load: () => Promise<T>): Loaded<T> {
  const [data, set] = useState<T | null>(null);
  const [error, setError] = useState("");
  const latest = useRef(load);
  latest.current = load;
  const reload = useCallback(async () => {
    setError("");
    try {
      set(await latest.current());
    } catch (err) {
      setError(sentence(err));
    }
  }, []);
  useEffect(() => void reload(), [reload]);
  return { data, error, reload, set };
}

export const NOBODY: Api.MeView = { signedIn: false, demo: null, name: "", email: "", staff: false, driver: null };
export async function whoAmI(): Promise<Api.MeView> {
  try {
    return await get("/me", Api.MeView);
  } catch (err) {
    if (err instanceof ApiError && err.code === "not_signed_in") return NOBODY;
    throw err;
  }
}
