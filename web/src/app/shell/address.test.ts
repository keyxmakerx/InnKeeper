import { expect, test } from "vitest";
import { address, screenAt } from "./address";

const story = "aaaaaaaa-0000-4000-8000-000000000001";

test("every address leads to its own screen", () => {
  expect(screenAt("")).toEqual({ name: "start" });
  expect(screenAt(address.start)).toEqual({ name: "start" });
  expect(screenAt(address.begin(story))).toEqual({ name: "begin", scene: story });
  expect(screenAt(address.play(story))).toEqual({ name: "play", story });
  expect(screenAt(address.write(story))).toEqual({ name: "write", story });
  expect(screenAt(address.collection)).toEqual({ name: "collection" });
  expect(screenAt(address.change(story))).toEqual({ name: "change", thing: story });
  expect(screenAt(address.share("story", story))).toEqual({ name: "share", what: "story", id: story });
  expect(screenAt(address.services)).toEqual({ name: "services" });
  expect(screenAt(address.settings)).toEqual({ name: "settings" });
  expect(screenAt(address.security)).toEqual({ name: "security" });
});

test("anything else leads nowhere, names included", () => {
  for (const hash of [
    "#settings",
    "#/story/",
    "#/story/the-last-room",
    `#/begin/${story}/write`,
    `#/story/${story}/`,
    `#/story/${story}/read`,
    `#/story/${story}/write/more`,
    `#x/story/${story}`,
    "#/collection/marta/change",
    `#/collection/${story}/change/more`,
    `#/share/${story}`,
    `#/share/message/${story}`,
    `#/share/story/${story}/more`,
  ]) {
    expect(screenAt(hash), hash).toEqual({ name: "missing" });
  }
});
