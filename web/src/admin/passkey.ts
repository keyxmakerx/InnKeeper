import type { ConfirmPasskey } from "../protocol/ConfirmPasskey";
import type { PasskeyStart } from "../protocol/PasskeyStart";

/** Old browsers have passkeys, but cannot read the server's question. */
export const passkeysWork =
  "PublicKeyCredential" in window && "parseRequestOptionsFromJSON" in PublicKeyCredential;

/** The person closed the browser's question, or has no passkey for it. */
export class NoPasskey extends Error {
  /** The device already has one for this account. */
  readonly known: boolean;

  constructor(known: boolean) {
    super("no passkey");
    this.name = "NoPasskey";
    this.known = known;
  }
}

async function ask(question: () => Promise<Credential | null>): Promise<unknown> {
  let credential: Credential | null;
  try {
    credential = await question();
  } catch (error) {
    if (!(error instanceof DOMException)) throw error;
    throw new NoPasskey(error.name === "InvalidStateError");
  }
  if (!(credential instanceof PublicKeyCredential)) throw new NoPasskey(false);
  // Only the parts that the server needs: it refuses the browser's extras.
  const { id, rawId, type, response } = credential.toJSON();
  return { id, rawId, type, response };
}

export async function makePasskey({ ticket, options }: PasskeyStart): Promise<ConfirmPasskey> {
  const publicKey = PublicKeyCredential.parseCreationOptionsFromJSON(
    options.publicKey as PublicKeyCredentialCreationOptionsJSON,
  );
  return { ticket, credential: await ask(() => navigator.credentials.create({ publicKey })) };
}

export async function usePasskey({ ticket, options }: PasskeyStart): Promise<ConfirmPasskey> {
  const publicKey = PublicKeyCredential.parseRequestOptionsFromJSON(
    options.publicKey as PublicKeyCredentialRequestOptionsJSON,
  );
  return { ticket, credential: await ask(() => navigator.credentials.get({ publicKey })) };
}
