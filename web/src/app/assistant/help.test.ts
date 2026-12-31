// @vitest-environment node
import { expect, test } from "vitest";
import { loadVault } from "../data/testing";
import { address, screenAt } from "../shell/address";
import { TOOLS } from "./desk";
import { isTopic, TOPIC_OF, TOPICS, topicsFor } from "./help";
import { sizeOf } from "./history";
import { instructions } from "./instructions";

loadVault();
const ID = "3f0c2f0e-8f5b-4c0e-9a51-0d6c3f0b7a11";
const tokens = (content: string) => sizeOf([{ role: "user", content }]);

test("every page of the app has a topic", () => {
  for (const to of Object.values(address)) {
    const hash = typeof to === "string" ? to : (to as (...ids: string[]) => string)(...(to === address.share ? ["story", ID] : [ID, ID]));
    const { name } = screenAt(hash);
    expect(name, hash).not.toBe("missing");
    expect(isTopic(TOPIC_OF[name]), hash).toBe(true);
  }
});

test("a request holds the names of the topics and none of their texts", () => {
  const sent = instructions(false) + JSON.stringify(TOOLS);
  for (const [name, text] of Object.entries(TOPICS)) {
    expect(sent).toContain(`"${name}"`);
    expect(sent).not.toContain(text.slice(0, 60));
    expect(tokens(text), name).toBeLessThan(300);
  }
  // It goes out with every question, so think twice before you raise this.
  // Raised four times: for the topic about connections, for the lines that show how somebody talks, for what makes somebody
  // whole, and for the sentence on what was made up.
  expect(tokens(sent)).toBeLessThan(3_310);
});

test("a model without tools gets what fits the question and the page, and not more", () => {
  expect(topicsFor("How do I invite a friend?", "start")).toEqual(["together", "stories"]);
  expect(topicsFor("Who can read what I write?", "play")).toEqual(["privacy", "playing"]);
  expect(topicsFor("Wie geht das?", "map")).toEqual(["map"]);
  expect(topicsFor("map voice ledger password", "library")).toHaveLength(3);
});
