// Every field that is typed into says what it is for, or `autocomplete="off"`.
import { globSync, readFileSync } from "node:fs";
import { parse } from "svelte/compiler";

/** Nothing is typed into these. */
const PRESSED = ["button", "checkbox", "color", "file", "hidden", "image", "radio", "range", "reset", "submit"];

const named = (field, name) =>
  field.attributes.find((one) => one.type === "Attribute" && one.name === name);
const isPressed = (field) => PRESSED.includes(named(field, "type")?.value?.[0]?.data);

function* fields(node) {
  if (!node || typeof node !== "object") return;
  if (node.type === "RegularElement" && ["input", "textarea"].includes(node.name)) yield node;
  for (const child of Object.values(node)) yield* fields(child);
}

const found = globSync("src/**/*.svelte").flatMap((file) => {
  const text = readFileSync(file, "utf8");
  return [...fields(parse(text, { modern: true, filename: file }).fragment)]
    .filter((field) => !isPressed(field) && !named(field, "autocomplete"))
    .map((field) => `${file}:${text.slice(0, field.start).split("\n").length}`);
});
if (found.length > 0) {
  console.error(`These fields need autocomplete, "off" for whatever a person writes:\n${found.join("\n")}`);
  process.exit(1);
}
