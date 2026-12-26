/**
 * How people talk in each kind of world: a note, and three samples of ordinary talk. All
 * of it is written for InnKeeper. Others were tried and read no better than nothing, see
 * "How people talk in a story's world" in `docs/architecture.md`. The samples have to stay
 * everyday questions and answers, because a model talks the way they do and recites
 * anything that stands out.
 *
 * A story keeps the text itself. So whoever changes one here has to know that stories with
 * the old text then say "Your own words".
 */
export interface World {
  id: string;
  name: string;
  text: string;
}

const SAMPLES =
  "Samples from other stories, only for the sound. Nobody and nothing in them belongs to this story, so never use their words.";

const world = (id: string, name: string, note: string, ...samples: string[][]): World => ({
  id,
  name,
  text: [note, SAMPLES, ...samples.map((lines) => lines.map((line) => `"${line}"`).join("\n"))].join("\n\n"),
});

export const WORLDS: readonly World[] = [
  world(
    "fantasy",
    "Fantasy, on the road or in a town",
    "It is another world, but its people talk the way people do anywhere: everyday words in the usual order, and I'm, don't and can't like everybody else. The world shows in what they talk about and whom they are polite to, never in old-fashioned grammar, sayings or riddles, unless somebody's own description says so.",
    ["Is the smith in?", "No, he's at his brother's. He should be back before dark.", "All right, I'll wait."],
    ["They didn't find him.", "Oh no. Are they still looking?", "They'll start again in the morning. It's too dark now."],
    ["Long day?", "Yeah.", "There's soup left, if you want some."],
  ),
  world(
    "city",
    "A city today",
    "It is today, in a town or a city. People talk quickly and casually, with yeah, sorry, hang on and never mind, and often answer while they do something else. They are brief with strangers and blunt with friends. Nobody makes a speech.",
    ["Is this seat taken?", "No, go ahead.", "Thanks."],
    ["I didn't get the job.", "Oh, I'm sorry. Did they say why?", "No. Just an email."],
    ["You okay?", "Yeah, just tired.", "Go to bed, then. I'll finish this."],
  ),
];
