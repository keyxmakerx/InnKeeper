import type { ServiceRef } from "../../protocol/ServiceRef";
import type { OfferedModel } from "../../protocol/OfferedModel";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { Models, MyService } from "../ai/mine.svelte";
import { originOf, PRESETS } from "../ai/service";
import { sameService } from "../ai/stream";
import { isHomeAddress } from "../chat/athome";
import { modelFor } from "../chat/models";
import type { ServiceShown } from "./parts";

/** The AI services that read a story: those that the host has allowed, or else the one
 * that would answer first. */
export function servicesFor(story: SavedRoleplay, { choices, default: usual }: Pick<Models, "choices" | "default">): readonly ServiceRef[] {
  if (story.readers.length > 0) return story.readers;
  const first = modelFor(story, "narrator", choices, usual);
  return first ? [first.model.ref.service] : [];
}

export type Described = Omit<ServiceShown, "id">;

/** What the others are told about an AI service. One of the host's own goes by its
 * company, never by its address or by the name that the host gave it. */
export function describe(
  { services, offered }: { services: readonly MyService[]; offered: readonly OfferedModel[] },
  ref: ServiceRef,
): Described | undefined {
  if ("global" in ref) {
    const known = offered.find(({ reader }) => sameService({ global: reader }, ref));
    return known && { name: known.service_name, local: known.local };
  }
  const own = services.find(({ id }) => id === ref.own);
  if (!own) return undefined;
  // Its program at home only hands the text on, and says to whom.
  if (own.through === "maple") return { name: "Maple", local: false };
  const address = own.base_url ?? "";
  // Some of these pass everything on to a company, and nobody here can tell which.
  if (isHomeAddress(address)) return { name: "A program that the host runs", local: false };
  const company = PRESETS.find(({ base_url, local }) => !local && originOf(base_url) === originOf(address));
  return { name: company?.name ?? "A service that the host chose", local: false };
}
