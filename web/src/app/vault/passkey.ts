import type { Bytes } from "./bytes";
import { type Unlocker, unlocker } from "./unlocker";

/**
 * Add this to the options of `navigator.credentials.create` and `.get`. It asks
 * the passkey for its unlock secret, which differs for every passkey. The input
 * is fixed for good: changing it would lock people out.
 */
export function passkeyExtensions(): AuthenticationExtensionsClientInputs {
  return { prf: { eval: { first: new TextEncoder().encode("innkeeper/v1/passkey-input") } } };
}

export interface PasskeyAnswer {
  /** Safe to send to the server. */
  json: Record<string, unknown>;
  /**
   * Opens the vault. Missing if this passkey cannot do that; many give nothing
   * when they are created, and only answer at a sign-in.
   */
  unlocker?: Unlocker;
}

/**
 * Splits what a passkey returned. Every passkey request must go through here:
 * `credential.toJSON()` contains the unlock secret.
 */
export async function readPasskey(credential: PublicKeyCredential): Promise<PasskeyAnswer> {
  // Copies the known fields instead of removing the bad one, so that a field
  // browsers add later is not sent either.
  const { id, rawId, type, authenticatorAttachment, response } = credential.toJSON();
  const json = { id, rawId, type, authenticatorAttachment, response };

  const first = credential.getClientExtensionResults().prf?.results?.first;
  const secret = first === undefined ? undefined : copyOf(first);
  if (secret?.length !== 32) return { json };
  const opener = await unlocker("passkey", secret);
  secret.fill(0);
  return { json, unlocker: opener };
}

function copyOf(source: BufferSource): Bytes {
  return ArrayBuffer.isView(source)
    ? new Uint8Array(source.buffer, source.byteOffset, source.byteLength).slice()
    : new Uint8Array(source).slice();
}
