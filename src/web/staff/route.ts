import { useEffect, useState } from "preact/hooks";

export interface Route {
  area: string;
  id: string;
  query: URLSearchParams;
}
const read = (): Route => {
  const [path = "", query = ""] = location.hash.replace(/^#\/?/, "").split("?");
  const [area = "", id = ""] = path.split("/");
  return { area, id, query: new URLSearchParams(query) };
};

/** The panel is one page; where you are in it lives after the #, so every view has a link. */
export function useRoute(): Route {
  const [route, set] = useState(read);
  useEffect(() => {
    const change = (): void => set(read());
    addEventListener("hashchange", change);
    return () => removeEventListener("hashchange", change);
  }, []);
  return route;
}
/** Changes the address without a new step in the history, for filters. */
export function refine(area: string, query: URLSearchParams): void {
  const text = query.toString();
  history.replaceState(null, "", `#/${area}${text ? `?${text}` : ""}`);
  dispatchEvent(new HashChangeEvent("hashchange"));
}
