import * as z from "zod";

/** What the sealed cookie carries. The browser can neither read nor change it. */
export const SessionData = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("account"),
    accessToken: z.string(),
    accessUntil: z.number(),
    refreshToken: z.string(),
  }),
  z.object({
    kind: z.literal("demo"),
    scope: z.string(),
    as: z.enum(["rider", "driver", "staff"]),
    until: z.number(),
  }),
]);
export type SessionData = z.infer<typeof SessionData>;

const COOKIE = "wayfare_session";
const ACCOUNT_SECONDS = 30 * 24 * 60 * 60;
export const DEMO_SECONDS = 12 * 60 * 60;

const bytes = new TextEncoder();
const toText = (b: Uint8Array): string => btoa(String.fromCharCode(...b)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
const toBytes = (s: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(s.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));

export class Sessions {
  private key: Promise<CryptoKey> | undefined;
  constructor(private readonly secret: string) {
    if (secret.length < 32) throw new Error("The session secret needs at least 32 characters.");
  }

  private sealingKey(): Promise<CryptoKey> {
    this.key ??= crypto.subtle
      .importKey("raw", bytes.encode(this.secret), "HKDF", false, ["deriveKey"])
      .then((base) =>
        crypto.subtle.deriveKey(
          { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(), info: bytes.encode("wayfare session v1") },
          base,
          { name: "AES-GCM", length: 256 },
          false,
          ["encrypt", "decrypt"],
        ),
      );
    return this.key;
  }

  async cookie(data: SessionData): Promise<string> {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const sealed = new Uint8Array(
      await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await this.sealingKey(), bytes.encode(JSON.stringify(data))),
    );
    const age = data.kind === "demo" ? DEMO_SECONDS : ACCOUNT_SECONDS;
    return `${COOKIE}=${toText(iv)}.${toText(sealed)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${age}`;
  }

  readonly cleared = `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

  /** Null for no cookie, and for one this server did not seal. */
  async read(request: Request): Promise<SessionData | null> {
    const value = new RegExp(`(?:^|; )${COOKIE}=([\\w-]+)\\.([\\w-]+)`).exec(request.headers.get("cookie") ?? "");
    if (!value?.[1] || !value[2]) return null;
    try {
      const open = await crypto.subtle.decrypt({ name: "AES-GCM", iv: toBytes(value[1]) }, await this.sealingKey(), toBytes(value[2]));
      return SessionData.parse(JSON.parse(new TextDecoder().decode(open)));
    } catch (err) {
      if (err instanceof DOMException || err instanceof z.ZodError) return null;
      throw err;
    }
  }
}
