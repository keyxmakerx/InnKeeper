import { mount, unmount } from "svelte";
import { beforeEach, expect, test, vi } from "vitest";
import { address } from "./address";
import { Leaving, somethingTyped } from "./unsent.svelte";
import Unsent from "./Unsent.test.svelte";

const story = "aaaaaaaa-0000-4000-8000-000000000001";
const form = address.libraryPublish();

/** The shell's part, with the screen it would show. */
function shell() {
  const leaving = new Leaving();
  const shown = { hash: location.hash };
  const moved = () => {
    if (leaving.moved()) shown.hash = location.hash;
  };
  addEventListener("hashchange", moved);
  const close = () => {
    removeEventListener("hashchange", moved);
    leaving.close();
  };
  return { leaving, shown, close };
}

/** Like a press on a link, or on the browser's buttons. */
async function go(to: string | number) {
  const moved = new Promise((done) => addEventListener("hashchange", done, { once: true }));
  if (typeof to === "number") history.go(to);
  else location.hash = to;
  await moved;
  // The step back that follows a question.
  await new Promise((done) => setTimeout(done, 20));
}

const typed = { now: false };
let page: ReturnType<typeof shell>;
let onPage: object;

beforeEach(async () => {
  history.replaceState(null, "", `/${address.start}`);
  page = shell();
  await go(form);
  typed.now = false;
  onPage = mount(Unsent, { target: document.body, props: { typed: () => typed.now } });
  return async () => {
    page.close();
    await unmount(onPage);
  };
});

test("a form with nothing typed lets go", async () => {
  await go(address.settings);
  expect(page.leaving.asking).toBeUndefined();
  expect(page.shown.hash).toBe(address.settings);
});

test("a link away from something typed asks, and staying keeps the address", async () => {
  typed.now = true;
  expect(somethingTyped()).toBe(true);
  await go(address.settings);
  expect(page.leaving.asking?.to).toBe(address.settings);
  expect(page.shown.hash).toBe(form);
  expect(location.hash).toBe(form);
  page.leaving.stay();
  expect(page.leaving.asking).toBeUndefined();

  // The link was not followed, so the way back is as it was.
  typed.now = false;
  await go(-1);
  expect(page.shown.hash).toBe(address.start);
});

test("leaving goes where the link led", async () => {
  typed.now = true;
  await go(address.play(story));
  const moved = new Promise((done) => addEventListener("hashchange", done, { once: true }));
  page.leaving.leave();
  await moved;
  expect(location.hash).toBe(address.play(story));
  expect(page.shown.hash).toBe(address.play(story));
  expect(page.leaving.asking).toBeUndefined();
});

test("the back button asks too, and leaving goes back", async () => {
  typed.now = true;
  await go(-1);
  expect(page.leaving.asking?.to).toBe(address.start);
  expect(location.hash).toBe(form);
  expect(page.shown.hash).toBe(form);

  const moved = new Promise((done) => addEventListener("hashchange", done, { once: true }));
  page.leaving.leave();
  await moved;
  expect(location.hash).toBe(address.start);
  expect(page.shown.hash).toBe(address.start);
  // Forward is still the form, as after any press on the back button.
  await go(1);
  expect(page.shown.hash).toBe(form);
});

test("an entry that lost its place does not lead astray", async () => {
  // As after a private link was taken out of the address.
  await go(-1);
  history.replaceState(null, "", location.href);
  await go(1);
  typed.now = true;
  await go(-1);
  expect(page.leaving.asking).toBeDefined();
  expect(page.shown.hash).toBe(form);
  // It looked like a link, and the step back for a link led nowhere.
  await vi.waitFor(() => expect(location.hash).toBe(form));
  page.leaving.stay();

  // And it goes on as before.
  await go(address.settings);
  expect(page.leaving.asking?.to).toBe(address.settings);
  expect(location.hash).toBe(form);
  page.leaving.leave();
  await vi.waitFor(() => expect(page.shown.hash).toBe(address.settings));
});

test("after loading the page again, the entries around are still known", async () => {
  page.close();
  page = shell();
  typed.now = true;
  await go(-1);
  expect(page.leaving.asking).toEqual({ to: address.start, step: -1 });
  expect(location.hash).toBe(form);
});

test("a form that is gone no longer asks", async () => {
  typed.now = true;
  await unmount(onPage);
  expect(somethingTyped()).toBe(false);
  await go(address.settings);
  expect(page.shown.hash).toBe(address.settings);
});

test("a second press while asked changes nothing on the page", async () => {
  typed.now = true;
  await go(address.settings);
  const stepped = vi.spyOn(history, "go");
  await go(address.collection);
  expect(stepped).not.toHaveBeenCalled();
  stepped.mockRestore();
  expect(location.hash).toBe(form);
  expect(page.shown.hash).toBe(form);
  // The first wish stands.
  expect(page.leaving.asking?.to).toBe(address.settings);
});

/** The step back that follows a question is on its way until `arrive`. */
async function heldBack(press: () => void) {
  const real = history.go.bind(history);
  let arrive = () => {};
  const held = vi.spyOn(history, "go").mockImplementation((step) => void (arrive = () => real(step)));
  press();
  await vi.waitFor(() => expect(page.leaving.asking).toBeDefined());
  held.mockRestore();
  return () => arrive();
}

test("whoever leaves at once, before the step back has arrived, still leaves", async () => {
  for (const [press, to] of [
    [() => history.back(), address.start],
    [() => void (location.hash = address.settings), address.settings],
  ] as const) {
    if (location.hash !== form) await go(form);
    typed.now = true;
    const arrive = await heldBack(press);
    expect(location.hash).toBe(to);
    page.leaving.leave();
    expect(page.leaving.asking).toBeUndefined();
    arrive();
    await vi.waitFor(() => expect(page.shown.hash).toBe(to));
    await new Promise((done) => setTimeout(done, 50));
    expect([location.hash, page.shown.hash]).toEqual([to, to]);
    // Leaving took the form's question away. The next round has one again.
    await unmount(onPage);
    onPage = mount(Unsent, { target: document.body, props: { typed: () => typed.now } });
    typed.now = false;
  }
});

test("whoever stays at once is not asked a second time", async () => {
  typed.now = true;
  const arrive = await heldBack(() => history.back());
  page.leaving.stay();
  arrive();
  await vi.waitFor(() => expect(location.hash).toBe(form));
  await new Promise((done) => setTimeout(done, 50));
  expect(page.leaving.asking).toBeUndefined();
  expect(page.shown.hash).toBe(form);
});

test("if the step back never arrives, leaving goes on by itself", async () => {
  typed.now = true;
  await heldBack(() => history.back());
  page.leaving.leave();
  await vi.waitFor(() => expect(page.shown.hash).toBe(address.start), { timeout: 2000 });
  expect(location.hash).toBe(address.start);
});
