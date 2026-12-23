import { expect, test, vi } from "vitest";
import type { ModelSettings } from "../../protocol/ModelSettings";
import { ApiFailure } from "../api";
import type { Found } from "./kinds";
import { offerAll, settingsFor } from "./offer";

const found = (model: string, more: Partial<Found> = {}): Found => ({
  model,
  name: model,
  purpose: "chat",
  context_tokens: null,
  tools: null,
  reads_scans: false,
  ...more,
});
const ALL = { explicit: true, tools: true, enabled: true };

test("what the service says about a model counts, and the rest is said once for all", () => {
  const tools = (more: Partial<Found>, all = ALL) => settingsFor(found("a/one", more), all).tools;
  expect(tools({ tools: false })).toBe(false);
  expect(tools({ tools: true }, { ...ALL, tools: false })).toBe(true);
  expect(tools({})).toBe(true);
  expect(tools({ purpose: "decisions" })).toBe(false);
  const long = found("a/one", { name: "n".repeat(70), context_tokens: 8192, purpose: "pictures" });
  expect(settingsFor(long, { ...ALL, enabled: false })).toEqual({
    model: "a/one",
    name: "n".repeat(60),
    purpose: "pictures",
    context_tokens: 8192,
    explicit_allowed: true,
    tools: false,
    enabled: false,
    picture_setup: null,
  });
});

test("one that is refused does not hold up the rest", async () => {
  const add = vi.fn(async ({ model }: ModelSettings) => {
    if (model === "b") throw new ApiFailure("conflict");
    return { id: model };
  });
  const added: string[] = [];
  const three = [found("a"), found("b"), found("c")];
  const refused = await offerAll(three, ALL, add, ({ model }) => added.push(model));
  expect(added).toEqual(["a", "c"]);
  expect(refused).toEqual([{ model: three[1], why: "This service already has that model here." }]);
});

test("a server that is gone, or a proof that is not given, ends it", async () => {
  const two = [found("a"), found("b")];
  const gone = vi.fn(() => Promise.reject(new ApiFailure("offline")));
  await expect(offerAll(two, ALL, gone, () => {})).rejects.toThrow("offline");
  expect(gone).toHaveBeenCalledOnce();
  const declined = vi.fn(async () => undefined);
  expect(await offerAll(two, ALL, declined, () => {})).toEqual([]);
  expect(declined).toHaveBeenCalledOnce();
});
