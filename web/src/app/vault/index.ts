/**
 * Everything the rest of the app may use from the vault. `docs/vault-format.md`
 * explains the formats and the usual order of calls.
 */
export { fromBase64, toBase64 } from "./bytes";
export {
  keepOnDevice,
  lockVault,
  noteActivity,
  reopenOnDevice,
  TRUSTED_IDLE,
} from "./device";
export { VaultError, type VaultErrorCode } from "./error";
export { lockCount, onLock } from "./lock";
export { type PasskeyAnswer, passkeyExtensions, readPasskey } from "./passkey";
export {
  acceptEntered,
  enterPassword,
  newPassword,
  oldPasswordUnlocker,
  type PasswordKeys,
  type PasswordSetup,
} from "./password";
export { type PasswordStrength, passwordStrength, SHORTEST_PASSWORD } from "./strength";
export {
  dropUnlocker,
  newRecoveryCode,
  recoveryUnlocker,
  type Unlocker,
  type UnlockKind,
} from "./unlocker";
export {
  addUnlocker,
  createVault,
  type OpenVault,
  openOldVault,
  openVault,
  type Place,
  takeOutKey,
  vaultOf,
  type WrappedCopy,
} from "./vault";
export {
  openShare,
  readShareLink,
  type SealedShare,
  sealShare,
  shareFinder,
  shareLink,
  takeShareFromAddress,
} from "./share";
/** A story with several people. Its many names stay together: `together.sealRecord`. */
export * as together from "./together";
