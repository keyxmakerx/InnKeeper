import { expect, test } from "vitest";
import { RecordApi } from "./api";

const refused = () => Response.json({ code: "vault_unproven" }, { status: 403 });

test("a request that is refused only after another one has shown the key is sent again", async () => {
  let shown = 0;
  let late = () => {};
  const waiting = new Promise<void>((resolve) => (late = resolve));
  const asked = new Map<string, number>();
  const api = new RecordApi(
    async (input) => {
      const path = String(input);
      const times = (asked.get(path) ?? 0) + 1;
      asked.set(path, times);
      if (path === "/api/auth/vault/show") {
        shown++;
        return new Response(null, { status: 204 });
      }
      if (times > 1) return new Response(path);
      if (path === "/slow") await waiting;
      return refused();
    },
    false,
    () => [{ id: "vault", proof: "proof" }],
  );
  const slow = api.look("/slow");
  expect(await (await api.look("/quick")).text()).toBe("/quick");
  late();
  expect(await (await slow).text()).toBe("/slow");
  expect(shown).toBe(1);
});

test("without a key that fits, a request is refused after one try", async () => {
  let calls = 0;
  const api = new RecordApi(async () => (calls++, refused()), false, () => [{ id: "vault", proof: "proof" }]);
  await expect(api.look("/records")).rejects.toMatchObject({ code: "vault_unproven" });
  await expect(api.look("/records")).rejects.toMatchObject({ code: "vault_unproven" });
  // Two requests, and the key once.
  expect(calls).toBe(3);
});
