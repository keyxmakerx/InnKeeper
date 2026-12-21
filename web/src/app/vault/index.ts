/**
 * Everything the rest of the app may use from the vault. `docs/vault-format.md`
 * explains the formats and the usual order of calls.
 */
export { fromBase64, toBase64 } from "./bytes";
export { forgetDevice, keepOnDevice, reopenOnDevice } from "./device";
export { VaultError, type VaultErrorCode } from "./error";
export { type PasskeyAnswer, passkeyExtensions, readPasskey } from "./passkey";
export {
  enterPassword,
  newPassword,
  oldPasswordUnlocker,
  type PasswordKeys,
  type PasswordSetup,
  SHORTEST_PASSWORD,
} from "./password";
export { newRecoveryCode, recoveryUnlocker, type Unlocker, type UnlockKind } from "./unlocker";
export {
  addUnlocker,
  createVault,
  type OpenVault,
  openVault,
  type Place,
  type WrappedCopy,
} from "./vault";
