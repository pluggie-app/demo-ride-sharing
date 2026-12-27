import type { JSX } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Button } from "../ui";
import { refine } from "./route";

interface Filters {
  words: string;
  setWords: (words: string) => void;
  /** Sets one filter; its `unset` value leaves the address. */
  change: (name: string, value: string, unset: string) => void;
  clear: () => void;
  pick: <T extends string>(name: string, label: string, options: Record<T, string>, unset: T) => JSX.Element;
}
/** The filters of a long list. They live in the address, so a filtered list has a link. */
export function useFilters(area: string, query: URLSearchParams): Filters {
  const [words, setWords] = useState(query.get("q") ?? "");
  const change = (name: string, value: string, unset: string): void => {
    const next = new URLSearchParams(query);
    if (value === unset) next.delete(name);
    else next.set(name, value);
    if (name !== "page") next.delete("page");
    refine(area, next);
  };
  useEffect(() => {
    if (words.trim() === (query.get("q") ?? "")) return;
    const t = setTimeout(() => change("q", words.trim(), ""), 300);
    return () => clearTimeout(t);
  }, [words]);
  return {
    words,
    setWords,
    change,
    clear: () => (setWords(""), refine(area, new URLSearchParams())),
    pick: (name, label, options, unset) => (
      <select aria-label={label} value={query.get(name) ?? unset} onChange={(e) => change(name, e.currentTarget.value, unset)}>
        {Object.entries<string>(options).map(([value, word]) => (
          <option key={value} value={value}>
            {word}
          </option>
        ))}
      </select>
    ),
  };
}

export function Pager({ page, pages, go }: { page: number; pages: number; go: (page: string) => void }): JSX.Element | null {
  if (pages < 2) return null;
  return (
    <nav class="pager" aria-label="Pages">
      <Button kind="quiet" disabled={page <= 1} onClick={() => go(String(page - 1))}>
        Newer
      </Button>
      <span>
        {page} of {pages}
      </span>
      <Button kind="quiet" disabled={page >= pages} onClick={() => go(String(page + 1))}>
        Older
      </Button>
    </nav>
  );
}
