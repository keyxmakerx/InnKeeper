import type { PasskeyStart } from "../../protocol/PasskeyStart";
import { isPasskey } from "../../ui/passkeyFields";
import { passkeyExtensions, readPasskey, type Unlocker } from "../vault";
import type { PasskeyProof } from "./api";

/** Whether this browser can use passkeys the way this app needs them. */
export const passkeysWork = (): boolean =>
  typeof PublicKeyCredential !== "undefined" &&
  "parseRequestOptionsFromJSON" in PublicKeyCredential &&
  "parseCreationOptionsFromJSON" in PublicKeyCredential;

export interface UsedPasskey {
  /** The passkey's own id, as browsers name it. */
  id: string;
  /** Safe to send. */
  proof: PasskeyProof;
  /** Missing if the passkey can only sign in. Drop it after use. */
  unlocker?: Unlocker;
}

/** Asks for any passkey of this site, or for `only` that one. */
export async function usePasskey(start: PasskeyStart, only?: string): Promise<UsedPasskey> {
  const asked = start.options.publicKey as PublicKeyCredentialRequestOptionsJSON;
  const publicKey = PublicKeyCredential.parseRequestOptionsFromJSON({
    ...asked,
    ...(only !== undefined && { allowCredentials: [{ type: "public-key", id: only }] }),
  });
  publicKey.userVerification = "required";
  publicKey.extensions = passkeyExtensions();
  return answer(start, await navigator.credentials.get({ publicKey }));
}

/** Asks the browser to make a passkey. */
export async function makePasskey(start: PasskeyStart): Promise<UsedPasskey> {
  const publicKey = PublicKeyCredential.parseCreationOptionsFromJSON(
    start.options.publicKey as PublicKeyCredentialCreationOptionsJSON,
  );
  publicKey.authenticatorSelection = {
    ...publicKey.authenticatorSelection,
    residentKey: "required",
    requireResidentKey: true,
    userVerification: "required",
  };
  publicKey.extensions = passkeyExtensions();
  return answer(start, await navigator.credentials.create({ publicKey }));
}

async function answer(start: PasskeyStart, credential: Credential | null): Promise<UsedPasskey> {
  if (!isPasskey(credential)) throw new DOMException("", "NotAllowedError");
  const { json, unlocker } = await readPasskey(credential);
  return {
    id: credential.id,
    proof: { ticket: start.ticket, credential: json },
    ...(unlocker && { unlocker }),
  };
}
