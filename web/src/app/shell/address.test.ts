import { expect, test } from "vitest";
import { address, screenAt } from "./address";

const story = "aaaaaaaa-0000-4000-8000-000000000001";

test("every address leads to its own screen", () => {
  expect(screenAt("")).toEqual({ name: "start" });
  expect(screenAt(address.start)).toEqual({ name: "start" });
  expect(screenAt(address.begin(story))).toEqual({ name: "begin", scene: story });
  expect(screenAt(address.play(story))).toEqual({ name: "play", story });
  expect(screenAt(address.write(story))).toEqual({ name: "write", story });
  expect(screenAt(address.write(story, story))).toEqual({ name: "write", story, piece: story });
  expect(screenAt(`${address.write(story)}/Greywether`)).toEqual({ name: "missing" });
  expect(screenAt(address.map(story))).toEqual({ name: "map", story });
  expect(screenAt(address.map(story, "write"))).toEqual({ name: "map", story, from: "write" });
  expect(screenAt(address.map(story, story))).toEqual({ name: "map", story, map: story });
  expect(screenAt(address.mindmap(story))).toEqual({ name: "mindmap", of: story });
  expect(screenAt(address.mindmap(story, story))).toEqual({ name: "mindmap", of: story, middle: story });
  expect(screenAt(`${address.mindmap(story)}/Greywether`)).toEqual({ name: "missing" });
  expect(screenAt(address.sceneMap(story))).toEqual({ name: "sceneMap", scene: story });
  expect(screenAt(address.sceneMap(story, story))).toEqual({ name: "sceneMap", scene: story, map: story });
  expect(screenAt(`${address.sceneMap(story)}/write`)).toEqual({ name: "missing" });
  expect(screenAt(address.libraryMaps)).toEqual({ name: "library", page: { at: "browse", only: "maps" } });
  expect(screenAt(address.libraryPublishMap(story, story))).toEqual({
    name: "library",
    page: { at: "publish", map: { story, map: story } },
  });
  expect(screenAt(address.collection)).toEqual({ name: "collection" });
  expect(screenAt(address.change(story))).toEqual({ name: "change", thing: story });
  expect(screenAt(address.likes(story))).toEqual({ name: "likes", persona: story });
  expect(screenAt(address.share("story", story))).toEqual({ name: "share", what: "story", id: story });
  const at = (hash: string) => screenAt(hash);
  expect(at(address.library)).toEqual({ name: "library", page: { at: "browse" } });
  expect(at(address.libraryYours)).toEqual({ name: "library", page: { at: "yours" } });
  expect(at(address.libraryItem(story))).toEqual({ name: "library", page: { at: "item", id: story } });
  expect(at(address.libraryCreator(story))).toEqual({
    name: "library",
    page: { at: "creator", id: story },
  });
  expect(at(address.libraryPublish())).toEqual({ name: "library", page: { at: "publish" } });
  expect(at(address.libraryPublish(story))).toEqual({
    name: "library",
    page: { at: "publish", id: story },
  });
  expect(screenAt(address.services)).toEqual({ name: "services" });
  expect(screenAt(address.settings)).toEqual({ name: "settings" });
  expect(screenAt(address.look)).toEqual({ name: "settings", page: "look" });
  expect(screenAt(address.reading)).toEqual({ name: "settings", page: "reading" });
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
    `#/story/${story}/map/more`,
    `#/story/${story}/map/write/more`,
    `#x/story/${story}`,
    "#/collection/marta/change",
    `#/collection/${story}/change/more`,
    `#/share/${story}`,
    `#/share/message/${story}`,
    `#/share/story/${story}/more`,
    "#/library/item/wren",
    `#/library/${story}`,
    `#/library/by/${story}/more`,
    `#x/library/item/${story}`,
  ]) {
    expect(screenAt(hash), hash).toEqual({ name: "missing" });
  }
});
