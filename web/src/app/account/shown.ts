import { here } from "./account.svelte";
import { showKeys } from "./api";
import type { ErrorBody } from "../../protocol/ErrorBody";

/**
 * `fetch` for our own server. What belongs to a person it tells only to a session
 * that has shown the key of their stories. The page does that before they open. If
 * the server has lost that, as with a backup, it refuses before it does anything,
 * so this shows the key and asks once more.
 */
export async function fetchShown(path: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const response = await fetch(path, init);
  if (response.status !== 403 || !(await wantsKey(response.clone()))) return response;
  if (here.place.at !== "open") return response;
  try {
    await showKeys([here.place.vault]);
  } catch {
    return response;
  }
  return fetch(path, init);
}

async function wantsKey(response: Response): Promise<boolean> {
  const body = (await response.json().catch(() => null)) as ErrorBody | null;
  return body?.code === "vault_unproven";
}
