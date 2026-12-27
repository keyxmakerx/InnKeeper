import { expect, test } from "vitest";
import { contextOf, explain, type Target } from "./index";

const own = (base_url: string, through?: "maple") => ({ own: { base_url, through } }) as Target;
const offered = (local: boolean) => ({ global: { local } }) as Target;

test("a model that does not say how much it reads is taken for a small one only at home", () => {
  const assumed = (target: Target) => contextOf({ target, context_tokens: null });
  expect(assumed(own("https://ai.example/v1"))).toBe(32_768);
  expect(assumed(own("http://127.0.0.1:8080/v1", "maple"))).toBe(32_768);
  expect(assumed(own("http://localhost:11434/v1"))).toBe(8192);
  expect(assumed(offered(false))).toBe(32_768);
  expect(assumed(offered(true))).toBe(8192);
});

test("a program on another machine at home is at home as well", () => {
  const assumed = (host: string, through?: "maple") =>
    contextOf({ target: own(`http://${host}:11434/v1`, through), context_tokens: null });
  const home = "10.0.0.5 172.16.0.2 172.31.9.9 192.168.1.20 169.254.3.4 100.64.0.1 100.127.8.8 [fd12:3456::1] [fc00::1] [fe80::1] [febf::1] nas nas.local NAS.lan box.home ai.internal ai.home.arpa nas.local.";
  for (const host of home.split(" ")) expect(assumed(host), host).toBe(8192);
  const online = "11.0.0.5 172.15.0.2 172.32.0.2 192.169.1.20 100.63.0.1 100.128.0.1 [2001:db8::1] [fec0::1] ai.example local.example 10.example fd12.example";
  for (const host of online.split(" ")) expect(assumed(host), host).toBe(32_768);
  expect(assumed("192.168.1.20", "maple")).toBe(32_768);
});

test("what a service says goes first, then the user's own number", () => {
  const target = own("https://ai.example/v1");
  expect(contextOf({ target, context_tokens: 4096 }, 60_000)).toBe(4096);
  expect(contextOf({ target, context_tokens: null }, 60_000)).toBe(60_000);
});

test("whoever sent too much reads where to set less", () => {
  expect(explain("context_too_long")).toMatch(/“AI services”.*“How it writes”.*“How much of the chat to send”/);
});
