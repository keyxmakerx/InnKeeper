import { expect, test } from "vitest";
import type { TogetherList } from "../../../protocol/TogetherList";
import { ApiError, type Data } from "../../data";
import { giveUpPlaces, placesOf } from "./places";

const info = (story: string, player: string, host: string, state = "open") => ({ story, player, host, state });
const LIST = {
  stories: [
    info("inn", "me-inn", "me-inn"),
    info("mill", "me-mill", "me-mill", "ended"),
    info("ferry", "me-ferry", "ana"),
    info("tower", "me-tower", "tom", "ended"),
  ],
  asked: ["me-orchard", "me-unknown"],
  left: [{ story: "quay", player: "me-quay", last_day: 0 }],
} as unknown as TogetherList;

const player = (story: string, name: string, by: string) => ({ role: "player", story, name, by, me: { player: `me-${story}` } });
const BOOKS = [
  { role: "host", story: "inn", chat: "own", me: { player: "me-inn" } },
  player("ferry", "The last ferry", "Ana"),
  player("orchard", "The orchard", "Una"),
];
const data = {
  list: async () => BOOKS.map((content, n) => ({ id: `${n}`, state: "open", content })),
  get: async (id: string) => (id === "own" ? { state: "open", content: { name: "The inn" } } : undefined),
} as unknown as Data;

function pretend(fail: Record<string, ApiError["code"]> = {}) {
  const calls: string[] = [];
  const call = (what: string) => async (one: string | { story: string; erase?: boolean }) => {
    const said = typeof one === "string" ? `${what} ${one}` : `${what} ${one.story}${one.erase ? " and erase" : ""}`;
    calls.push(said);
    if (fail[said]) throw new ApiError(fail[said]);
  };
  const server = { list: async () => LIST, leave: call("leave"), end: call("end"), refuse: call("refuse"), erase: call("erase") };
  return { server, calls };
}

test("names the stories that a new lock ends or leaves", async () => {
  expect(await placesOf(pretend().server, data)).toEqual({
    hosted: ["The inn"],
    joined: [
      { name: "The last ferry", host: "Ana" },
      { name: "The orchard", host: "Una" },
      { name: "", host: "" },
    ],
    wrote: true,
  });
});

test("ends one's own, leaves the others, and lets what has ended be read", async () => {
  const { server, calls } = pretend();
  await giveUpPlaces(server, data, false);
  expect(calls).toEqual(["end inn", "leave ferry", "refuse orchard"]);
});

test("takes along what one wrote, also where one has left or it has ended", async () => {
  const { server, calls } = pretend();
  await giveUpPlaces(server, data, true);
  expect(calls).toEqual(["end inn", "leave ferry and erase", "erase tower", "erase quay", "refuse orchard"]);
});

test("goes on where nothing is left to do, and stops where nobody knows", async () => {
  const over = pretend({ "end inn": "not_found", "leave ferry": "vault_unproven" });
  await giveUpPlaces(over.server, data, false);
  expect(over.calls).toHaveLength(3);
  const alone = pretend({ "end inn": "offline" });
  await expect(giveUpPlaces(alone.server, data, false)).rejects.toMatchObject({ code: "offline" });
  expect(alone.calls).toEqual(["end inn"]);
});
