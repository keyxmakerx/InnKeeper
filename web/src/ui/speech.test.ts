import { expect, test } from "vitest";
import { readSpeech } from "./speech";

/** Shorthand: speech in <>, strong in [], emphasis in {}, addresses in ||. */
function look(message: string): string[] {
  return readSpeech(message).map((runs) =>
    runs
      .map((run) => {
        let text = run.address ? `|${run.text}|` : run.text;
        if (run.em) text = `{${text}}`;
        if (run.strong) text = `[${text}]`;
        return run.speech ? `<${text}>` : text;
      })
      .join(""),
  );
}

test.each([
  ["speech in either kind of quote", "“Late,” she says. \"Again.\"", ["<“Late,”> she says. <\"Again.\">"]],
  ["speech that goes on in the next paragraph", "“One.\n\n“Two.” Three.", ["<“One.>", "<“Two.”> Three."]],
  ["marks that are never closed", "\"Well, she says.\n\nHe *nods and *smiles.", ["\"Well, she says.", "He *nods and *smiles."]],
  ["one open mark inside another", "He **turns, *nods and *smiles.", ["He **turns, *nods and *smiles."]],
  ["marks for emphasis", "*Slowly*, then **all at once**.", ["{Slowly}, then [all at once]."]],
  ["emphasis inside speech", "“Not *that* one.”", ["<“Not ><{that}>< one.”>"]],
  ["stars and lines that mean nothing", "2 * 3 and snake_case and *", ["2 * 3 and snake_case and *"]],
  ["actions with room inside the stars", "* sits down * “Well?”\n*nods * Yes.", ["{ sits down } <“Well?”>\n{nods } Yes."]],
  ["a list", "* one\n* two *more*", ["* one\n* two {more}"]],
  ["a list with bold words", "* **Marta:** keeps the inn\n* a lamp, **very** old", ["* [Marta:] keeps the inn\n* a lamp, [very] old"]],
  ["actions after something said or a sentence", "\"Well?\" * sits down * He waits. * nods *", ["<\"Well?\"> { sits down } He waits. { nods }"]],
  ["sums at the start of a line", "2 * 3 * 4", ["2 * 3 * 4"]],
  ["an inch mark", 'A 5" nail', ['A 5" nail']],
  ["paragraphs", "One.\n\n \nTwo.\nStill two.", ["One.", "Two.\nStill two."]],
  ["markup as plain text", "<img src=x onerror=alert(1)>", ["<img src=x onerror=alert(1)>"]],
  ["an address without its full stop", "See https://a.example/x.", ["See |https://a.example/x|."]],
  ["nothing at all", " \n\n ", []],
])("%s", (_, message, expected) => {
  expect(look(message)).toEqual(expected);
});

test("speech still being written has its colour at once", () => {
  const runs = readSpeech("She looks up. “You are", true)[0]!;
  expect(runs.map(({ text, speech }) => [text, speech])).toEqual([["She looks up. ", false], ["“You are", true]]);
});

test("no letter is lost, except the marks", () => {
  const message = "h*a*h “ho” http nothttp https:// \"x_y_z\" ” “";
  expect(readSpeech(message)[0]!.map((run) => run.text).join("")).toBe(message.replaceAll("*", ""));
});

test("hostile text is read quickly", () => {
  for (const piece of ["*a", "**", ". * ", ". * **", "* **", "_ ", "“\"", "h", "https://", "\n \n", "\n ", "https://a" + "!".repeat(20)]) {
    const start = performance.now();
    readSpeech(piece.repeat(50_000));
    expect(performance.now() - start, piece).toBeLessThan(1500);
  }
});
