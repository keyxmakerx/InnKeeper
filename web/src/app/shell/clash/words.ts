import type { Collection } from "../../../protocol/Collection";
import { importanceNames } from "../../../ui/importance";
import { type Clash, isFields, keyOf, type Step } from "./compare";

/** What a record is, where its name does not say it. */
const THINGS: Record<Collection, string> = {
  character: "A character",
  chat: "A story",
  message: "A message",
  persona: "Someone you play",
  lorebook: "A lorebook",
  lore: "An entry of a lorebook",
  preset: "A set of AI settings",
  provider: "An AI service",
  settings: "A setting",
  memory: "A memory",
  map: "A map of a story or a scene",
  own: "Something that is different in one story",
  scene: "A scene",
  kind: "A kind of your own",
  share: "Something you shared or were given",
  together: "Your place in a story with other people",
};

const FIELDS: Record<string, string> = {
  name: "Name",
  title: "Title",
  text: "Text",
  summary: "In one line",
  description: "Description",
  picture: "Picture",
  accent: "Colour",
  tags: "Tags",
  creator: "Who made it",
  age: "Age",
  sections: "Sections",
  importance: "How important",
  usage: "Comes in",
  place: "Where the AI reads it",
  shows: "How strongly it shows",
  links: "Goes with",
  ties: "Who belongs to them",
  what: "What they are",
  line: "In one line",
  spoiler: "Hidden from you at first",
  voice: "How they speak",
  called: "What the AI calls them",
  nicknames: "Nicknames",
  openings: "Ways in",
  examples: "Lines that show how they talk",
  talkativeness: "Speaks up unasked",
  wordiness: "How much they say",
  playable: "You can play them",
  books: "Lorebooks",
  lore_fits: "Lore that fits the scene",
  think_first: "Thinking before a reply",
  level: "How open it is",
  taste: "Uses your taste",
  lines: "What you enjoy or are tired of",
  phrases: "Words you’re tired of",
  sfw: "For SFW stories",
  nsfw: "For NSFW stories",
  edge: "For Edge stories",
  only: "Only when you play",
  home: "Only for an AI on this computer",
  notices: "Looks for what you enjoy",
  waiting: "What was noticed",
  refused: "What is not you",
  services: "AI services that may get it",
  short_lines: "Short lines in a talk",
  skip_dull: "Skipping dull parts",
  traits: "Traits",
  moods: "Moods",
  colours: "Colours of the page",
  plan: "How the event goes",
  cast: "Who is in it",
  groups: "Groups",
  narrator: "Narrator",
  narrator_voice: "The narrator's AI model",
  outside_voice: "Answers outside of the story",
  background_model: "The model for work in the background",
  default_model: "Your usual AI model",
  keeper_model: "The assistant's AI model",
  director_model: "Your usual scene director",
  picture_model: "Your usual model for pictures",
  readers: "AI services that may read it",
  personas: "Who you can play",
  playing: "Who you play now",
  turns: "Whose turn it is",
  talk: "Talking among themselves",
  ledger: "The Ledger",
  stamps: "Time and place",
  stamp: "Time and place",
  instructions: "Instructions for the AI",
  closing: "The last thing the AI reads",
  note: "Author's note",
  newest: "Where the story goes on",
  adjusted: "Changes only for this story",
  page: "How the page looks",
  kind: "Kind",
  for_story: "Made for a story",
  shipped: "Came with InnKeeper",
  left_empty: "Parts that stay empty",
  clothes_left: "Whose clothes aren’t asked about",
  plain_left: "Places that stay without a description",
  limits: "What must not happen",
  wishes: "Secret wishes",
  look_back: "How far back it looks",
  close: "When it gets close",
  word: "Your own word that ends it",
  first_move: "Who may make the first move",
  pace: "How fast it goes",
  detail: "How it’s told",
  leads: "Who leads",
  dark: "How dark it may get",
  checks_in: "They check in now and then",
  calm_after: "A calm moment afterwards",
  every_time: "Every time",
  may_begin: "May make the first move",
  yes: "Your answer",
  themes: "Themes",
  hidden: "Kept from the AI",
  models: "Models",
  enabled: "In use",
  always: "Always used",
  words: "Trigger words",
  chance: "Chance",
  order: "Order",
  locked: "Locked",
  parent: "Lorebook",
  reader: "Read by",
  present: "Who was there",
  known: "They were there",
  known_by: "Known by",
  kept: "Lines that stay as they are",
  out_of_character: "Outside of the story",
  no_retention: "Only companies that do not keep the text",
  unnoticed: "Nobody notices",
  inside: "Lies inside",
  distance: "How far apart places are",
  look: "How it is drawn",
  spots: "Where places lie",
  within: "Places inside of others",
  left_off: "Taken off the map",
  thought_of: "Places that you thought of",
  suggested: "Places that Keeper thought of",
  ways: "Ways",
  shapes: "Rooms and painted ground",
  things: "Things",
  sown: "Things laid with the brush",
  markers: "Your signs",
  own: "Things of your own",
  brushes: "Your brushes",
  secret: "Secret",
  now: "What it is now",
  told: "Told all the same",
  forgotten: "Never told",
  "playing+elsewhere": "Who you play now, and who is somewhere else",
  "now+secret": "What it is now, and whether it is a secret",
  "service+model": "AI model",
  sometime: "Comes some time, by itself",
  "since+from+until": "When it comes",
  reveals: "Whose secret comes out",
  "piece+section": "Which secret",
  "text+known_by": "What it says, and who knows it",
  "base_url+key+kind+id": "Address and key",
};

const human = (name: string) => {
  const words = name.replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
};
export const fieldName = (name: string) =>
  FIELDS[name] ?? (name.startsWith("text+") ? FIELDS.text! : human(name));

/** Fields that hold one word out of a few, which the program chose. */
const CHOICES = new Set(["accent", "wordiness", "style", "order", "place", "stamps", "runs", "icon", "built_in", "length", "again", "reader", "also_rule", "shows", "first_move", "pace", "detail", "afterwards", "leads", "dark", "when", "how"]);

/** The name of another record, if it is here and opens. */
export type Names = (id: string) => string | undefined;

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

/** What to call a record on the page. Never in the address or the page's title. */
export function titleOf(collection: Collection, content: unknown): string {
  if (!isFields(content)) return THINGS[collection];
  // Its name can tell of a place that nobody should know of yet.
  if (collection === "map" && content.inside) return "A map inside a place";
  if (collection === "own") {
    const now = isFields(content.now) ? content.now : {};
    if ("short" in now) return "A short form for the AI";
    const name = isFields(now.piece) && text(now.piece.name);
    return name ? `${name}, as in one story` : THINGS.own;
  }
  if (collection === "message") return `A message${text(content.name) && ` from ${text(content.name)}`}`;
  if (collection === "settings") {
    if (content.about === "ai") return "Your usual AI model";
    if (content.about === "taste") return "Your taste";
    if (content.about === "not_again") return "Words you’re tired of";
    if (content.about === "levels") return "What you want in stories of a level";
    if (content.about === "close") return "What you want when it gets close";
    if (content.about === "trash") return "What lies in the trash can";
    if (content.about === "name") return "The name of a device or passkey";
    return THINGS.settings;
  }
  return text(content.name) || text(content.title) || THINGS[collection];
}

/** What a clash is about, such as "Her past: text". */
export function nameOf({ path }: Clash, whole: unknown, names: Names): string {
  const parts: string[] = [];
  let at = whole;
  let member = false;
  for (const step of path) {
    if (typeof step === "string") {
      // What every record has around it, and what a story has of its own.
      const isAround = step === "content" || step === "now" || step === "piece" || step === "short";
      if (isAround && parts.length === 0) {
        at = isFields(at) ? at[step] : undefined;
        continue;
      }
      if (member && step === "place") parts.push("Where they are");
      else if (step === "instructions" && path.includes("narrator")) parts.push("How the narrator tells it");
      else parts.push(fieldName(step));
      at = isFields(at) ? at[step] : undefined;
      continue;
    }
    at = Array.isArray(at) ? at.find((entry) => keyOf(entry) === step.entry) : undefined;
    member = isFields(at) && "piece" in at;
    const own = isFields(at) ? text(at.title) || text(at.name) : "";
    // "Sections" says less than the title of the one it is about.
    const list = parts.pop();
    parts.push(own || names(step.entry) || list || "");
  }
  // A section's text goes by its title alone.
  if (parts.length > 1 && path.at(-1) === "text") parts.pop();
  return parts.filter(Boolean).join(": ") || "What it says";
}

/** What a clash on a map is about. No name and no value, because the user may have
 * hidden that place from themselves. */
export function nameOnMap({ path }: Clash): string {
  const field = path.find((step) => typeof step === "string" && step !== "content");
  if (field === "called") return "What places are called";
  return typeof field === "string" ? fieldName(field) : "What is on it";
}

/** Whether it is about a secret wish. The page shows only that, because its hints can
 * be covered, and somebody may look over the user's shoulder. */
export const isWish = ({ path }: Clash): boolean => path.includes("wishes");

const UUID = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/;

/** Never shown in words. */
const UNSAID = new Set(["section", "id", "no_retention", "wishes", "hints"]);

/** A value as the page shows it. An empty text shows as "Empty". */
export function valueText(value: unknown, names: Names, step?: Step): string {
  const field = typeof step === "string" ? step : undefined;
  if (value === null || value === undefined) return "";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") return String(value);
  if (typeof value === "string") {
    if (field === "picture") return "A picture";
    if (field === "importance" && value in importanceNames) {
      return importanceNames[value as keyof typeof importanceNames];
    }
    if (UUID.test(value)) return names(value) ?? "Something that is not on this device";
    return field && CHOICES.has(field) ? human(value) : value;
  }
  if (Array.isArray(value)) {
    if (field === "told") {
      return value.map((one) => valueText(isFields(one) ? one.who : one, names)).join(", ");
    }
    const each = value.map((entry) => valueText(entry, names, field)).filter(Boolean);
    return each.join(value.some(isFields) ? "\n" : ", ");
  }
  // A message with what was made from it. The text says which one it is.
  if (field?.startsWith("text+revision")) return text((value as { text?: unknown }).text);
  // The person asked not to be told when.
  if (field === "sometime" || field === "since+from+until") return "Some time, by itself";
  const entries = Object.entries(value).filter(([name]) => !UNSAID.has(name));
  return entries
    .map(([name, one]) => {
      // Nobody has to see a key to know which one it is.
      if (name === "key") {
        const key = one ? String(one) : "";
        // The end of a short one would be most of it.
        return key.length >= 12 ? `Key: ends in ${key.slice(-4)}` : key ? "A key" : "No key";
      }
      const said = valueText(one, names, name);
      if (!said) return "";
      if (entries.length === 1) return said;
      return `${name === "base_url" ? "Address" : fieldName(name)}: ${said}`;
    })
    .filter(Boolean)
    .join("\n");
}

/** Whether both can stay, one after the other. */
export function canKeepBoth({ path, here, there }: Clash): boolean {
  const last = path.at(-1);
  const long = ["text", "summary", "description", "examples", "instructions", "closing"];
  return (
    typeof last === "string" && long.includes(last) && Boolean(text(here)) && Boolean(text(there))
  );
}
