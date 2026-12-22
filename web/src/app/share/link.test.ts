import { afterEach, expect, test, vi } from "vitest";

vi.mock("../vault", () => ({ takeShareFromAddress: () => "secret" }));
const { isFollowed, offerTo, putAside, watchForLinks } = await import("./link.svelte");

function follow() {
  location.hash = "#share=secret";
  watchForLinks();
}
afterEach(putAside);

test("a link stays with whoever was signed in when it was followed", () => {
  follow();
  offerTo("robin");
  // The vault locked, or the session ran out.
  offerTo("robin");
  expect(isFollowed()).toBe(true);
  offerTo("quinn");
  expect(isFollowed()).toBe(false);
});

test("a link that is followed before signing in is for whoever comes in", () => {
  follow();
  offerTo("quinn");
  expect(isFollowed()).toBe(true);
});

test("a link that is followed later has nothing to do with the one before", () => {
  follow();
  offerTo("robin");
  follow();
  offerTo("quinn");
  expect(isFollowed()).toBe(true);
});
