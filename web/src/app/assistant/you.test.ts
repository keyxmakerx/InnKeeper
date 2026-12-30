import { expect, test } from "vitest";
import { forPerson } from "./you";

test.each([
  ["Tom hands the lamp to {{user}}.", "Tom hands the lamp to you."],
  ["She trusts {{user}}, and nobody else.", "She trusts you, and nobody else."],
  ["{{user}}'s coat hangs there.", "Your coat hangs there."],
  ["Fog. {{user}} can hear the bell.", "Fog. You can hear the bell."],
  ["{{user}} waits for the ferry.", "Ada waits for the ferry."],
  ["Fog lies on the quay while {{user}} waits.", "Fog lies on the quay while Ada waits."],
  ["Tom looks at {{user}}. {{user}} is a guest, and {{user}}’s bag is wet.", "Tom looks at Ada. Ada is a guest, and Ada’s bag is wet."],
  ["Nobody is there.", "Nobody is there."],
])("“%s” reads “%s”", (text, read) => expect(forPerson(text, "Ada")).toBe(read));

test("without a name it is the person's character", () => {
  expect(forPerson("{{user}} waits, and {{user}}'s bag is wet.", undefined)).toBe("Your character waits, and your character's bag is wet.");
});
