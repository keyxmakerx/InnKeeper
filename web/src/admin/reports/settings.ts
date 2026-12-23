/** What InnKeeper itself calls the fields of a story. Whatever is missing from the
    lists in this file stands among the texts, so a gap never hides anything. */
export const FIELDS = new Set(
  `
  accent adults_in_messages after_event after_messages after_pause again age also
  also_rule always among_messages any below beside_cast blocks body books built_in
  called cast chance character closing description enabled event exact_case examples
  explicit fact from group groups heading https icon id importance instructions kind
  kinds lasts links look_back messages most name narrator note number openings order
  outcome outcomes own owner page patterns people percent person picture pictures piece
  pieces place places plan play playable point present reached reader repeat scene
  sections speaker speaks spoiler stage stamp starts story style summary tags
  talkativeness text themes time title turns unnoticed usage voice watched when_it_fits
  when_linked whole_words wordiness words changes creator day
  by covered drafted_from_private entry firmness hints kept ledger level limits line
  lines locked now on other outfits revision revisions secret shows state wishes
  `.match(/\w+/g),
);

const set = (words: string) => new Set(words.split(" "));

/** The ready-made words of each field that offers a choice. Anywhere else the same
    word is somebody's own, such as the tag "minor". */
export const CHOICES = new Map(
  Object.entries({
    accent: "gray red orange gold green teal blue purple pink",
    again: "never",
    also_rule: "any all not_all none",
    blocks: "divider",
    body: "lorebook",
    built_in: "person place faction thing event rule plot other",
    from: "gone narrator",
    icon: "person place banner box hourglass scroll thread dot heart star moon flame leaf paw crown sword shield key coin book eye skull",
    importance: "minor supporting standard important critical",
    order: "natural list pooled manual",
    place: "auto instructions before_characters after_characters scenario end stage nearby away",
    present: "gone narrator",
    reader: "everyone character narrator",
    shows: "hint noticeable strong",
    speaks: "when_needed first_each_round last_each_round when_asked",
    style: "none voices_everyone",
    wordiness: "few_words usual talkative",
  }).map(([field, words]) => [field, set(words)]),
);

/** Fields that hold a number, a yes or no, or an id. Not here, because they matter
    for judging something: the age, the picture and what the sender said about ages
    and sexual content. */
export const NUMBERS = set(
  "always below chance character enabled event exact_case group id lasts links look_back messages most number order outcome own owner patterns people percent person piece playable repeat speaker spoiler stage talkativeness unnoticed watched when_it_fits when_linked whole_words",
);
