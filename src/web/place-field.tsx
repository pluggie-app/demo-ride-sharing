import type { JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import * as Api from "../shared/api";
import { PLACES } from "../shared/places";
import { get, sentence } from "./api";

export type Spot = Api.SpotInput;

const KNOWN: Api.PlaceView[] = PLACES.map(({ name, area, lat, lng }) => ({ name, area, lat, lng }));
const plain = (s: string): string => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const known = (q: string): Api.PlaceView[] => KNOWN.filter((p) => plain(`${p.name} ${p.area}`).includes(plain(q)));

interface Props {
  id: string;
  label: string;
  value: Spot | null;
  onPick: (spot: Spot) => void;
  onFocus?: () => void;
}
/** A combobox over well-known spots at once, and every Monaco address after a short pause. */
export function PlaceField({ id, label, value, onPick, onFocus }: Props): JSX.Element {
  const [text, setText] = useState<string | null>(null);
  const [found, setFound] = useState<Api.PlaceView[]>([]);
  const [note, setNote] = useState("");
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const open = text !== null;
  const query = (text ?? "").trim();

  useEffect(() => {
    setActive(0);
    setFound([]);
    setNote("");
    if (query.length < 3) return;
    let over = false;
    const wait = setTimeout(() => {
      setNote("Searching addresses…");
      get(`/places?q=${encodeURIComponent(query)}`, Api.Places).then(
        ({ places }) => {
          if (over) return;
          setFound(places);
          setNote(places.length === 0 && known(query).length === 0 ? "Nothing found in Monaco. Try a street or a landmark." : "");
        },
        (err: unknown) => !over && setNote(sentence(err)),
      );
    }, 350);
    return () => {
      over = true;
      clearTimeout(wait);
    };
  }, [query]);

  const near = known(query);
  const options = open ? [...near, ...found.filter((f) => !near.some((n) => n.name === f.name))].slice(0, 7) : [];
  const pick = (p: Api.PlaceView | undefined): void => {
    if (!p) return;
    onPick({ label: p.name, lat: p.lat, lng: p.lng });
    setText(null);
  };
  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) return setText("");
      const by = e.key === "ArrowDown" ? 1 : -1;
      setActive((a) => (options.length ? (a + by + options.length) % options.length : 0));
    } else if (e.key === "Enter" && open) {
      e.preventDefault();
      pick(options[active]);
    } else if (e.key === "Escape" && open) {
      e.preventDefault();
      setText(null);
    }
  };
  return (
    <div class="place-field">
      <label for={id}>{label}</label>
      <input
        ref={input}
        id={id}
        role="combobox"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={open && options.length > 0 ? `${id}-${active}` : undefined}
        autocomplete="off"
        spellcheck={false}
        placeholder="Landmark or address"
        value={text ?? value?.label ?? ""}
        onFocus={() => {
          setText("");
          onFocus?.();
        }}
        onInput={(e) => setText(e.currentTarget.value)}
        onBlur={() => setText(null)}
        onKeyDown={onKeyDown}
      />
      {open && (
        <div class="options">
          <ul role="listbox" id={`${id}-list`} aria-label={label}>
            {options.map((p, i) => (
              <li
                key={`${p.name}${p.lat}`}
                id={`${id}-${i}`}
                role="option"
                aria-selected={i === active}
                onPointerDown={(e) => e.preventDefault()}
                onClick={() => {
                  pick(p);
                  input.current?.blur();
                }}
                onPointerEnter={() => setActive(i)}
              >
                <b>{p.name}</b>
                <span>{p.area}</span>
              </li>
            ))}
          </ul>
          <p role="status">{note}</p>
        </div>
      )}
    </div>
  );
}
