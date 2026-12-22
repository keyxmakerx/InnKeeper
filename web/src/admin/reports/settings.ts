/** What InnKeeper itself calls the fields of a story, and its ready-made choices.
    Everything that is not here stands among the texts, so a field that is missing
    in these lists is never hidden. */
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
  `.match(/\w+/g),
);

/** Harmless words, whoever wrote them. */
export const CHOICES = new Set(
  `
  after_characters all any auto away banner before_characters blue book box character
  coin critical crown divider dot end event everyone eye faction few_words
  first_each_round flame gold gone gray green heart hourglass important instructions key
  last_each_round leaf list lorebook manual minor moon narrator natural nearby never
  none not_all orange other paw person pink place plot pooled purple red rule scenario
  scroll shield skull stage standard star supporting sword talkative teal thing thread
  usual voices_everyone when_asked when_needed
  `.match(/\w+/g),
);

/** Settings that matter for judging something. */
export const TELLING = new Set(["age", "explicit", "picture"]);
