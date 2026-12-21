// @vitest-environment node
import { afterAll, beforeAll, expect, test } from "vitest";
import { Device, TestServer } from "./testing";

let server: TestServer;

beforeAll(async () => {
  server = await TestServer.start();
}, 300_000);
afterAll(() => server.stop());

test("2,000 characters and a chat of 10,000 messages reach a second device", async () => {
  const person = await server.signUp();
  const { data } = await Device.open(person);
  const chat = await data.save({ collection: "chat", content: "a long story" });
  const text = "The ferry leaves at dusk. ";
  await data.saveAll(
    Array.from({ length: 2000 }, (_, n) => ({
      collection: "character",
      content: { name: `Guest ${n}`, card: text.repeat(200) },
    })),
  );
  await data.saveAll(
    Array.from({ length: 10_000 }, (_, n) => ({
      collection: "message",
      parent: chat,
      content: { n, text: text.repeat(20) },
    })),
  );
  await data.sync();
  expect(await data.unsent()).toBe(0);

  const other = await Device.open(person);
  await other.data.sync();
  expect(await other.data.list("character")).toHaveLength(2000);
  const messages = await other.data.list<{ n: number }>("message", chat);
  const numbers = messages.map((message) => message.state === "open" && message.content.n);
  expect(new Set(numbers).size).toBe(10_000);

  // Once in step, one new message costs one small answer and not the whole chat.
  await data.save({ collection: "message", parent: chat, content: { n: -1 } });
  await data.sync();
  let received = 0;
  other.network = async (send) => {
    const response = await send();
    received += (await response.clone().text()).length;
    return response;
  };
  await other.data.sync();
  expect(received).toBeLessThan(2000);
  expect(await other.data.list("message", chat)).toHaveLength(10_001);
  data.close();
  other.data.close();
}, 120_000);
