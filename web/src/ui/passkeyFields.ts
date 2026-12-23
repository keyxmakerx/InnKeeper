/**
 * What a passkey answered, in the form that servers read. Field by field, because
 * password managers that answer in the browser's place may bring an object on which
 * the browser's own `toJSON` fails. The unlock secret is not among the fields.
 */
export function passkeyFields(credential: PublicKeyCredential): Record<string, unknown> {
  const response = credential.response as Partial<
    AuthenticatorAttestationResponse & AuthenticatorAssertionResponse
  >;
  const { clientDataJSON, attestationObject, authenticatorData, signature, userHandle } = response;
  const rawId = base64url(credential.rawId);
  return {
    id: rawId,
    rawId,
    type: "public-key",
    response: {
      ...given({ clientDataJSON, attestationObject, authenticatorData, signature, userHandle }),
      ...(attestationObject && { transports: response.getTransports?.() ?? [] }),
    },
  };
}

/** Some managers answer with views instead of buffers. */
const given = (fields: Record<string, BufferSource | null | undefined>) =>
  Object.fromEntries(
    Object.entries(fields).flatMap(([name, bytes]) => (bytes ? [[name, base64url(bytes)]] : [])),
  );

function base64url(source: BufferSource): string {
  const bytes = ArrayBuffer.isView(source)
    ? new Uint8Array(source.buffer, source.byteOffset, source.byteLength)
    : new Uint8Array(source);
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

/** Some managers answer with a plain object of the same shape. */
export const isPasskey = (credential: Credential | null): credential is PublicKeyCredential =>
  credential?.type === "public-key";
