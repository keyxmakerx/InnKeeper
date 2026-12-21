import { VaultError } from "./error";
import type { Unlocker } from "./unlocker";

export const SHORTEST_PASSWORD = 14;

/**
 * The guesses a password must withstand, as a power of ten. Someone with a copy
 * of the database can guess without limit, and only the slow hash holds them up.
 */
const ENOUGH_GUESSES = 12;

export interface PasswordStrength {
  /** Whether `newPassword` accepts it. */
  strong: boolean;
  tooShort: boolean;
  /** From 0 to 1, for a strength bar. 1 is enough, if it is also long enough. */
  share: number;
  /** What makes it easy to guess, in plain English. */
  warning: string | null;
  suggestions: string[];
}

// Loaded on first use: the word lists are large.
let estimator: ReturnType<typeof loadEstimator> | undefined;

async function loadEstimator() {
  const [{ ZxcvbnFactory }, common, english] = await Promise.all([
    import("@zxcvbn-ts/core"),
    import("@zxcvbn-ts/language-common"),
    import("@zxcvbn-ts/language-en"),
  ]);
  return new ZxcvbnFactory({
    translations: english.translations,
    graphs: common.adjacencyGraphs,
    dictionary: { ...common.dictionary, ...english.dictionary },
  });
}

/**
 * The one judge of passwords: `newPassword` uses it too. Give it words that
 * belong to the person, such as their email address and name.
 */
export async function passwordStrength(
  password: string,
  personal: readonly string[] = [],
): Promise<PasswordStrength> {
  // Characters nobody can see would count as hard to guess.
  const seen = password
    .normalize("NFKC")
    .replace(/[\p{Default_Ignorable_Code_Point}\p{Cc}\p{Cf}]/gu, "")
    .trim();
  const tooShort = [...seen].length < SHORTEST_PASSWORD;
  estimator ??= loadEstimator().catch((error: unknown) => {
    estimator = undefined;
    throw error;
  });
  const words = personal.flatMap((word) => [word, ...word.split(/[^\p{L}\p{N}]+/u)]);
  const { guessesLog10, feedback } = (await estimator).check(seen, [
    "innkeeper",
    ...words.filter((word) => word !== ""),
  ]);
  const share = Math.max(0, Math.min(1, guessesLog10 / ENOUGH_GUESSES));
  return {
    strong: !tooShort && share === 1,
    tooShort,
    share,
    warning: feedback.warning,
    suggestions: feedback.suggestions,
  };
}

const accepted = new WeakSet<Unlocker>();

/** Only `newPassword` calls this, after the check. Not exported from the vault. */
export function acceptPassword(unlocker: Unlocker): void {
  accepted.add(unlocker);
}

/** Every new copy passes here, so no screen can lock a vault with a weak password. */
export function requireAccepted(unlocker: Unlocker): void {
  if (unlocker.kind === "password" && !accepted.has(unlocker)) {
    throw new VaultError("weak_password");
  }
}
