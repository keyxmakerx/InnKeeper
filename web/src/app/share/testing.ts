import { createHash } from "node:crypto";
import { ApiError } from "../data";
import { ShareApi } from "./api";

type Kept = { id: string; blob: Uint8Array<ArrayBuffer> | undefined; token?: string; hash: string };

const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("base64");
export const LAST_DAY = Math.floor(Date.now() / 86_400_000) * 86_400 + 7 * 86_400;

/** Stands in for the server's part of sharing, for unit tests. */
export class PretendShares extends ShareApi {
  readonly kept = new Map<string, Kept>();
  readonly reports: string[] = [];
  /** The next call gets no answer, though the server did it. */
  loseNext = false;

  private answer<T>(value: T): T {
    if (!this.loseNext) return value;
    this.loseNext = false;
    throw new ApiError("offline");
  }

  override async make(findHash: string, blob: Uint8Array<ArrayBuffer>) {
    const id = crypto.randomUUID();
    this.kept.set(findHash, { id, blob, hash: hash(blob) });
    return this.answer({ id, last_day: LAST_DAY, opened: false });
  }

  private at(find: string, token: string): Kept {
    const one = this.kept.get(hash(Buffer.from(find, "base64")));
    if (!one?.blob && one?.token !== token) throw new ApiError("not_found");
    if (one.token && one.token !== token) throw new ApiError("not_found");
    one.token = token;
    return one;
  }

  override async open(find: string, token: string) {
    const { blob } = this.at(find, token);
    if (!blob) throw new ApiError("not_found");
    return this.answer(blob);
  }

  override async done(find: string, token: string) {
    this.at(find, token).blob = undefined;
    return this.answer(LAST_DAY + 90 * 86_400);
  }

  override async report(secret: Uint8Array, blob: Uint8Array) {
    if (![...this.kept.values()].some((one) => one.hash === hash(blob))) throw new ApiError("not_found");
    this.reports.push(Buffer.from(secret).toString("base64url"));
  }
}
