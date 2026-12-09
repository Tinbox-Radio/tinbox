/**
 * Keeps a feed's password so that the database alone does not give it away: sealed with a key
 * the service holds outside the database (AES-256-GCM). Each seal is bound to its place
 * (`context`, the organisation and the feed), so a sealed password copied onto another feed does
 * not open there.
 */

export interface SecretBox {
  seal(plain: string, context: string): Promise<string>;
  /** Rejects with `SecretError` when the text was not sealed by this key for this context. */
  open(sealed: string, context: string): Promise<string>;
}

export class SecretError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "SecretError";
  }
}

const VERSION = "v1";
const IV_BYTES = 12;
const KEY_BYTES = 32;

const utf8 = (text: string): Uint8Array<ArrayBuffer> => new Uint8Array(new TextEncoder().encode(text));
const fromBase64Url = (text: string): Uint8Array<ArrayBuffer> => new Uint8Array(Buffer.from(text, "base64url"));
const toBase64Url = (bytes: ArrayBuffer | Uint8Array): string =>
  Buffer.from(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)).toString("base64url");

/**
 * A box around one key: 32 random bytes in base64 (`openssl rand -base64 32`). A key of another
 * length is refused, so a mistyped setting stops the service at start-up, not at the first save.
 */
export async function createSecretBox(keyBase64: string): Promise<SecretBox> {
  const raw = new Uint8Array(Buffer.from(keyBase64.trim(), "base64"));
  if (raw.byteLength !== KEY_BYTES) throw new SecretError("The secret key must be 32 bytes in base64.");
  const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);

  return {
    async seal(plain, context) {
      const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
      const sealed = await crypto.subtle.encrypt(
        { name: "AES-GCM", iv, additionalData: utf8(context) },
        key,
        utf8(plain),
      );
      return `${VERSION}.${toBase64Url(iv)}.${toBase64Url(sealed)}`;
    },

    async open(sealed, context) {
      const [version, iv, body, ...more] = sealed.split(".");
      if (version !== VERSION || iv === undefined || body === undefined || more.length > 0) {
        throw new SecretError("Not a sealed secret.");
      }
      try {
        const plain = await crypto.subtle.decrypt(
          { name: "AES-GCM", iv: fromBase64Url(iv), additionalData: utf8(context) },
          key,
          fromBase64Url(body),
        );
        return new TextDecoder("utf-8", { fatal: true }).decode(plain);
      } catch (cause) {
        throw new SecretError("The secret does not open with this key in this place.", { cause });
      }
    },
  };
}
