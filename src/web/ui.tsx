import type { ComponentChildren, JSX, RefObject } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import * as Api from "../shared/api";
import type { Turn } from "./streets";
import { post, sentence } from "./api";

export const euros = (cents: number): string => new Intl.NumberFormat("en-IE", { style: "currency", currency: "EUR" }).format(cents / 100);
export const km = (m: number): string => (m < 1000 ? `${Math.max(10, Math.round(m / 10) * 10)} m` : `${(m / 1000).toFixed(1)} km`);
export const mins = (s: number): string => `${Math.max(1, Math.round(s / 60))} min`;
export const when = (at: number): string => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(at);

export const STATUS_WORDS: Record<Api.TripView["status"], string> = {
  searching: "Finding a driver",
  to_pickup: "Driver on the way",
  waiting: "Driver at pick-up",
  on_trip: "On the trip",
  completed: "Finished",
  cancelled: "Cancelled",
  unmatched: "No driver found",
};

const PATHS = {
  swap: "M7 4v14m0 0-3-3m3 3 3-3M17 20V6m0 0-3 3m3-3 3 3",
  close: "M6 6l12 12M18 6 6 18",
  target: "M12 3v3m0 12v3M3 12h3m12 0h3M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z",
  check: "M5 12.5 10 17.5 19 7",
  user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 8c.6-3.6 3.4-5 7-5s6.4 1.4 7 5",
  straight: "M12 21V4m0 0-5 5m5-5 5 5",
  start: "M12 21V4m0 0-5 5m5-5 5 5",
  left: "M18 21v-8a3 3 0 0 0-3-3H5m0 0 5-5m-5 5 5 5",
  right: "M6 21v-8a3 3 0 0 1 3-3h10m0 0-5-5m5 5-5 5",
  "slight-left": "M16 21v-6L7 6m0 0v7m0-7h7",
  "slight-right": "M8 21v-6l9-9m0 0v7m0-7h-7",
  back: "M17 21V9a5 5 0 0 0-10 0v9m0 0-4-4m4 4 4-4",
  arrive: "M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21Zm0-9a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z",
} as const satisfies Record<string, string> & Record<Turn, string>;
export type IconName = keyof typeof PATHS;
export const Icon = ({ name }: { name: IconName }): JSX.Element => (
  <svg class="icon" viewBox="0 0 24 24" aria-hidden="true">
    <path d={PATHS[name]} />
  </svg>
);

interface ButtonProps {
  children: ComponentChildren;
  onClick?: () => void;
  kind?: "main" | "quiet" | "plain";
  type?: "button" | "submit";
  busy?: boolean;
  disabled?: boolean;
}
export const Button = ({ children, onClick, kind = "main", type = "button", busy = false, disabled = false }: ButtonProps): JSX.Element => (
  <button type={type} class={`button ${kind}`} onClick={onClick} disabled={disabled} aria-busy={busy}>
    {children}
  </button>
);

/** Yellow means temporary on the road, and simulated or test here. */
export const Temp = ({ children }: { children: ComponentChildren }): JSX.Element => <span class="temp">{children}</span>;

export const Problem = ({ text, retry }: { text: string; retry?: () => void }): JSX.Element => (
  <div class="problem" role="alert">
    <p>{text}</p>
    {retry && (
      <Button kind="quiet" onClick={retry}>
        Try again
      </Button>
    )}
  </div>
);
export const Loading = ({ label }: { label: string }): JSX.Element => (
  <div class="loading" role="status">
    <span class="visually-hidden">{label}</span>
    <i />
    <i />
    <i />
  </div>
);
export const Empty = ({ title, children }: { title: string; children?: ComponentChildren }): JSX.Element => (
  <div class="empty">
    <h3>{title}</h3>
    {children}
  </div>
);

interface FieldProps {
  label: string;
  name: string;
  type?: "text" | "email";
  autocomplete?: string;
  hint?: string;
  minLength?: number;
  maxLength?: number;
  value?: string;
}
export const Field = ({ label, name, type = "text", hint, value, ...rest }: FieldProps): JSX.Element => (
  <div class="field">
    <label for={`f-${name}`}>{label}</label>
    <input id={`f-${name}`} name={name} type={type as "text"} required defaultValue={value} aria-describedby={hint ? `f-${name}-hint` : undefined} {...rest} />
    {hint && (
      <p class="hint" id={`f-${name}-hint`}>
        {hint}
      </p>
    )}
  </div>
);

/** Sends a form once and shows the server's sentence when it is refused. */
export function useForm(send: (data: Record<string, string>) => Promise<void>): {
  onSubmit: (e: SubmitEvent) => void;
  busy: boolean;
  error: string;
} {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const onSubmit = (e: SubmitEvent): void => {
    e.preventDefault();
    if (busy || !(e.currentTarget instanceof HTMLFormElement)) return;
    const data = Object.fromEntries([...new FormData(e.currentTarget)].map(([k, v]) => [k, String(v)]));
    setBusy(true);
    setError("");
    send(data)
      .catch((err: unknown) => setError(sentence(err)))
      .finally(() => setBusy(false));
  };
  return { onSubmit, busy, error };
}

export const HOME: Record<Api.DemoRole, string> = { rider: "/app", driver: "/driver", support: "/staff", ops: "/staff", finance: "/staff" };
export const STAFF_ROLES: Api.DemoRole[] = ["support", "ops", "finance"];
export async function startDemo(as: Api.DemoRole): Promise<void> {
  await post("/demo", Api.MeView, { as });
  location.assign(HOME[as]);
}

export function DemoButtons({ roles = ["rider", "driver"], first = "main" }: { roles?: Api.DemoRole[]; first?: "main" | "quiet" }): JSX.Element {
  const [busy, setBusy] = useState<Api.DemoRole | null>(null);
  const [error, setError] = useState("");
  const words = { rider: "Try as a rider", driver: "Try as a driver", support: "Try as a support agent", ops: "Try as the operations manager", finance: "Try as finance" };
  const go = (as: Api.DemoRole): void => {
    if (busy) return;
    setBusy(as);
    setError("");
    startDemo(as).catch((err: unknown) => {
      setError(sentence(err));
      setBusy(null);
    });
  };
  return (
    <div>
      <div class="row">
        {roles.map((r, i) => (
          <Button key={r} kind={i === 0 ? first : "quiet"} busy={busy === r} onClick={() => go(r)}>
            {busy === r ? "Opening…" : words[r]}
          </Button>
        ))}
      </div>
      {error && <Problem text={error} />}
    </div>
  );
}

interface DialogProps {
  title: string;
  onClose: () => void;
  children: ComponentChildren;
}
export function Dialog({ title, onClose, children }: DialogProps): JSX.Element {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => ref.current?.showModal(), []);
  return (
    <dialog
      ref={ref}
      aria-labelledby="dialog-title"
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) ref.current?.close();
      }}
    >
      <div class="dialog-body">
        <header>
          <h2 id="dialog-title">{title}</h2>
          <button type="button" class="icon-button" aria-label="Close" onClick={() => ref.current?.close()}>
            <Icon name="close" />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}

export function Stars({ value }: { value: number }): JSX.Element {
  return (
    <span class="stars" role="img" aria-label={`${value} out of 5 stars`}>
      {"★".repeat(Math.round(value))}
      <span>{"★".repeat(5 - Math.round(value))}</span>
    </span>
  );
}

export const TripLine = ({ trip }: { trip: Api.TripView }): JSX.Element => (
  <ol class="leg">
    <li>
      <span class="visually-hidden">From </span>
      {trip.from.label}
    </li>
    <li>
      <span class="visually-hidden">To </span>
      {trip.to.label}
    </li>
  </ol>
);

/** Says that this is a demo visit and moves between its sides. */
export function DemoBar({ me }: { me: Api.MeView }): JSX.Element | null {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!me.demo) return null;
  const change = (as: Api.DemoRole): void => {
    setBusy(true);
    startDemo(as).catch((err: unknown) => {
      setError(sentence(err));
      setBusy(false);
    });
  };
  const leave = (): void => {
    setBusy(true);
    post("/demo/leave", Api.Done).then(
      () => location.assign("/"),
      (err: unknown) => {
        setError(sentence(err));
        setBusy(false);
      },
    );
  };
  const words: Record<Api.DemoRole, string> = { rider: "Rider", driver: "Driver", support: "Support", ops: "Manager", finance: "Finance" };
  return (
    <div class="demo-bar">
      {error ? (
        <p role="alert">
          <strong>{error}</strong>
        </p>
      ) : (
        <p>
          <b>
            Demo<span> visit.</span>
          </b>{" "}
          <span>Only you see it. It is cleared when you leave, or after four hours.</span>
        </p>
      )}
      <div role="group" aria-label="View the demo as">
        {Api.DemoRole.options.map((r) => (
          <button key={r} type="button" aria-pressed={me.demo === r} disabled={busy} onClick={() => me.demo !== r && change(r)}>
            {words[r]}
          </button>
        ))}
      </div>
      <button type="button" disabled={busy} onClick={leave}>
        Leave
      </button>
    </div>
  );
}

/** Brings a panel back to its top when what it shows changes. */
export function useTopOn(key: string): RefObject<HTMLElement | null> {
  const panel = useRef<HTMLElement>(null);
  useEffect(() => panel.current?.scrollTo(0, 0), [key]);
  return panel;
}
