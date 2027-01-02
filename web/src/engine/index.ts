/**
 * The roleplay engine, with types. Load the WebAssembly module first. Nothing
 * here sends or stores anything.
 */
import * as core from "../wasm/inn_wasm";
import { answer, run } from "./call";
import type { EventChange } from "../protocol/EventChange";
import type { EventState } from "../protocol/EventState";
import type { NarratorStyle } from "../protocol/NarratorStyle";
import type { MainInstructions } from "./types/MainInstructions";
import type { TasteLine } from "./types/TasteLine";
import type { TasteOffer } from "./types/TasteOffer";
import type { TiredPhrase } from "./types/TiredPhrase";
import type { TextLength } from "./types/TextLength";
import type { DueHint } from "./types/DueHint";
import type { DueTaste } from "./types/DueTaste";
import type { WishState } from "./types/WishState";
import type { HintNote } from "../protocol/HintNote";
import type { Reached } from "./types/Reached";
import type { AboutHints } from "./types/AboutHints";
import type { HintsSeen } from "./types/HintsSeen";
import type { Watched } from "./types/Watched";
import type { Aim } from "./types/Aim";
import type { Audience } from "../protocol/Audience";
import type { Arrival } from "./types/Arrival";
import type { Card } from "./types/Card";
import type { Direction } from "./types/Direction";
import type { DirectorQuestion } from "./types/DirectorQuestion";
import type { BuiltInStart } from "./types/BuiltInStart";
import type { ExportedBook } from "./types/ExportedBook";
import type { ExportedCard } from "./types/ExportedCard";
import type { Home } from "./types/Home";
import type { MapHome } from "../protocol/MapHome";
import type { ImportedBook } from "./types/ImportedBook";
import type { ImportedCharacter } from "./types/ImportedCharacter";
import type { Copied } from "./types/Copied";
import type { CopiedShare } from "./types/CopiedShare";
import type { Numbers } from "./types/Numbers";
import type { Prepared } from "./types/Prepared";
import type { ImportedCard } from "./types/ImportedCard";
import type { ImportedChat } from "./types/ImportedChat";
import type { KeptBack } from "./types/KeptBack";
import type { Lorebook } from "./types/Lorebook";
import type { WholeMaps } from "./map";
import type { MapPick } from "./types/MapPick";
import type { MessageReader } from "../protocol/MessageReader";
import type { Form } from "./types/Form";
import type { LoreQuestion } from "./types/LoreQuestion";
import type { ModelChoice } from "./types/ModelChoice";
import type { ModelRef } from "../protocol/ModelRef";
import type { Question } from "../protocol/Question";
import type { ModelSettings } from "./types/ModelSettings";
import type { PictureQuestion } from "./types/PictureQuestion";
import type { Prompt } from "./types/Prompt";
import type { Readers } from "./types/Readers";
import type { Room } from "./types/Room";
import type { Roleplay } from "./types/Roleplay";
import type { ShareChoice } from "./types/ShareChoice";
import type { Shared } from "./types/Shared";
import type { Speaker } from "./types/Speaker";
import type { NextQuestion } from "./types/NextQuestion";
import type { NextTurn } from "./types/NextTurn";
import type { ReplyEnd } from "./types/ReplyEnd";
import type { Over } from "./types/Over";
import type { Stretch } from "./types/Stretch";
import type { TurnSettings } from "./types/TurnSettings";
import type { Window } from "./types/Window";
import type { Story } from "./types/Story";
import type { Surprise } from "./types/Surprise";
import type { TextChoice } from "./types/TextChoice";
import type { StoryLimits } from "../protocol/StoryLimits";
import type { Tuning } from "../protocol/Tuning";
import type { Book } from "../protocol/Book";
import type { BuiltInKind } from "../protocol/BuiltInKind";
import type { KeptShare } from "../protocol/KeptShare";
import type { Kind } from "../protocol/Kind";
import type { KindRef } from "../protocol/KindRef";
import type { PlayerLimit } from "../protocol/PlayerLimit";
import type { PublicStory } from "../protocol/PublicStory";
import type { Publish } from "../protocol/Publish";
import type { SavedMessage } from "../protocol/SavedMessage";
import type { SavedRoleplay } from "../protocol/SavedRoleplay";
import type { Scene } from "../protocol/Scene";
import type { Section } from "../protocol/Section";
import type { SectionEdit } from "./types/SectionEdit";
import type { Share } from "../protocol/Share";
import type { ShareStatement } from "../protocol/ShareStatement";
import type { Thinks } from "./types/Thinks";
import type { Turns } from "../protocol/Turns";
import type { ServiceRef } from "../protocol/ServiceRef";
import type { Piece } from "../protocol/Piece";
import type { SceneDirector } from "../protocol/SceneDirector";
import type { LedgerChange } from "../protocol/LedgerChange";
import type { Going } from "../protocol/Going";
import type { GroupView } from "./types/GroupView";
import type { Went } from "./types/Went";
import type { Stamp } from "../protocol/Stamp";
import type { PlayerMessage } from "../protocol/PlayerMessage";
import type { PlayerPersona } from "../protocol/PlayerPersona";
import type { Present } from "../protocol/Present";
import type { TogetherCast } from "../protocol/TogetherCast";
import type { TogetherMessage } from "../protocol/TogetherMessage";
import type { TogetherNotes } from "../protocol/TogetherNotes";
import type { TogetherStory } from "../protocol/TogetherStory";
import type { Behind } from "./types/Behind";
import type { Arrived } from "./types/Arrived";
import type { Ids } from "./types/Ids";
import type { MoodTemplate } from "./types/MoodTemplate";
import type { Opened } from "./types/Opened";
import type { SharedMessage } from "./types/SharedMessage";
import type { StoryTime } from "./types/StoryTime";
import type { ViewedStory } from "./types/ViewedStory";
import type { Views } from "./types/Views";

export { EngineError, type EngineProblem } from "./call";

const json = JSON.stringify;
const newId = () => crypto.randomUUID();

/** Reads a card from a PNG or JSON file. */
export const importCard = (file: Uint8Array) =>
  answer<ImportedCard>(() => core.importCard(file));

export const cardToJson = (card: Card) => run(() => core.cardToJson(json(card)));

/** Puts a card in a PNG picture. Any other text in the picture is removed. */
export const cardToPng = (card: Card, picture: Uint8Array) =>
  run(() => core.cardToPng(json(card), picture));

export const importLorebook = (file: Uint8Array) =>
  answer<Lorebook>(() => core.importLorebook(file));

export const lorebookToJson = (book: Lorebook) => run(() => core.lorebookToJson(json(book)));

/** Reads a chat saved by SillyTavern. */
export const importChat = (file: Uint8Array) =>
  answer<ImportedChat>(() => core.importChat(file));

/** The text of a file for its owner to keep. `branch` is what stands on screen,
 * and of the messages in `covered` it only says that something is there. */
export const storyAsText = (
  roleplay: SavedRoleplay,
  branch: readonly SavedMessage[],
  covered: readonly string[],
  choice: TextChoice,
) => run(() => core.storyAsText(json(roleplay), json(branch), json(covered), json(choice)));

/**
 * What one voice may be told of a stored roleplay. Every prompt for a story made
 * of pieces starts here: never turn a piece into a card for the model, because a
 * card does not know who may read a section. Null if whom the user plays is not
 * in `story`. The messages in it are not sorted out yet: any request other than
 * `buildPrompt` chooses them with `messagesFor`.
 *
 * Make the narrator's for `nextTurn`, and then one for the voice that speaks.
 * A prompt for another voice is refused with "made_for_another". Set `chosen`,
 * `more_to_come`, `left`, `memories`, `ledger` and `passages` on the result.
 */
export const sceneFor = (story: Story, voice: Audience) =>
  answer<Roleplay | null>(() => core.sceneFor(json(story), json(voice)));

/**
 * What `sceneFor` left out for a voice and why, by the ids of the pieces and their
 * sections. For "What will be sent", beside the prompt's `parts`. Only for the
 * screen: it can name what the model must not know.
 */
export const keptBack = (story: Story, voice: Audience) =>
  answer<KeptBack[]>(() => core.keptBack(json(story), json(voice)));

/** The models set for a voice, for `chooseModel`. `user` is the user's default. */
export const modelsFor = (roleplay: SavedRoleplay, voice: Audience, user: ModelRef | null) =>
  answer<ModelSettings>(() => core.modelsFor(json(roleplay), json(voice), json(user)));

/**
 * Temperature and the like for a turn, how much to send, and where each comes from.
 * `own` are the user's settings for the chosen model, `context` how much it reads,
 * or null if it does not say. Put the prompt's stop words behind those in `params`,
 * because a service may take only the first few. Thoughts get room of their own,
 * so say how the model `thinks`.
 */
export const settingsFor = (
  roleplay: SavedRoleplay,
  voice: Audience,
  own: Tuning | null,
  context: number | null,
  thinks: Thinks = "no",
) =>
  answer<TurnSettings>(() =>
    core.settingsFor(json(roleplay), json(voice), json(own), context ?? undefined, json(thinks)),
  );

/**
 * Who speaks now, or why nobody does. Call it again after every reply, with the
 * `next` that `readReply` found.
 */
export const nextTurn = (
  scene: Roleplay,
  turns: Turns,
  stretch: Stretch,
  said: string | null = null,
) => answer<NextTurn>(() => core.nextTurn(json(scene), json(turns), json(stretch), said));

/**
 * Whether the last reply was over, by what `nextTurn` got as `said`: the user is
 * next, or nobody. Keep it, and give it as `waited` in the stretch once one more
 * reply has come. If it was `rest`, that reply's number in the stretch then goes
 * into `rested` too, which stays until a later one takes its place. Null if it goes on.
 */
export const cameOut = (scene: Roleplay, said: string | null) =>
  said === null ? null : answer<Over | null>(() => core.cameOut(json(scene), said));

/**
 * Whether a new reply, after `tidyReply`, repeats one just before it or opens with
 * a long stretch of one. `scene` is the one it was written for. In "Let them talk",
 * set `again` in the scene and ask the same speaker once more. What comes then takes
 * its place, unless it has no words. Do this once: a second repeat stands.
 */
export const saysItAgain = (scene: Roleplay, reply: string) =>
  run(() => core.saysItAgain(json(scene), reply));

/**
 * Whether a reply has anything to show, once our own lines are out. One without
 * words is never stored, shown or counted: go on with `afterEmpty`.
 */
export const hasWords = (reply: string) => core.hasWords(reply);

/**
 * Who tries now, after replies without words. `failed` holds who wrote them since
 * the last reply that had some, the oldest first. The rest is as it was for
 * `nextTurn`. Stops with "no_words" after three at most. Not for a refusal, which
 * is never tried again.
 */
export const afterEmpty = (
  scene: Roleplay,
  turns: Turns,
  stretch: Stretch,
  said: string | null,
  failed: Speaker[],
) =>
  answer<NextTurn>(() =>
    core.afterEmpty(json(scene), json(turns), json(stretch), said, json(failed)),
  );

/**
 * A small question for the AI service that wrote the last reply, for "Let them
 * talk". Call it after every reply that stands, with the `next` that `readReply` found as
 * `said`. Null if there is nothing to ask, and then `nextTurn` takes `said` as it
 * is. Otherwise it takes what `readWhoIsNext` found, also when that is null.
 */
export const askWhoIsNext = (
  scene: Roleplay,
  turns: Turns,
  stretch: Stretch,
  said: string | null,
) =>
  answer<NextQuestion | null>(() =>
    core.askWhoIsNext(json(scene), json(turns), json(stretch), said),
  );

/** What `nextTurn` takes as `said`. Null if the answer makes no sense. */
export const readWhoIsNext = (question: NextQuestion, reply: string): string | null =>
  run(() => core.readWhoIsNext(json(question), reply)) ?? null;

/**
 * What to ask the small AI that directs the scene, if the roleplay has one: a
 * model that only chooses. Ask it after a reply that stands, during the pause, with
 * the `next` that `readReply` found as `said`. After the user's own message it is only asked
 * whether to remember that, and no reply waits for it. Null if there is nothing
 * to ask.
 *
 * `state` and `questions` are sent as they are. If the answer comes in time,
 * `nextTurn` takes its `said`, unless that is null, and `askWhoIsNext` is not needed.
 */
export const askTheDirector = (
  scene: Roleplay,
  turns: Turns,
  stretch: Stretch,
  said: string | null,
  director: SceneDirector,
) =>
  answer<DirectorQuestion | null>(() =>
    core.askTheDirector(json(scene), json(turns), json(stretch), said, json(director)),
  );

/** `answers` holds one list for each question, as `decide` gives them. */
export const readTheDirector = (question: DirectorQuestion, answers: (number[] | null)[]) =>
  answer<Direction>(() => core.readTheDirector(json(question), json(answers)));

/**
 * The questions of `askTheDirector` or `askWhichLore` as one request to an ordinary
 * model, for when no model that only decides is directing. Give all of what it writes
 * to `readTheForm`, and never show or keep it.
 */
export const asAForm = (state: string, questions: readonly Question[]) =>
  answer<Form>(() => core.asAForm(state, json(questions)));

/** What `decide` would have answered. Null where it gave no number from the list. */
export const readTheForm = (questions: readonly Question[], written: string) =>
  answer<(number[] | null)[]>(() => core.readTheForm(json(questions), written));

/**
 * The changes to store with the last message of the story, after those that it has.
 * `found` is what `readTheWatched` gave, or empty.
 */
export const whatEventsDo = (story: Story, found: Reached[]) =>
  answer<EventChange[]>(() => core.whatEventsDo(json(story), json(found)));

/** How each event stands, by its id. One that is missing has not started. Only for the
 * user's screen. */
export const whereEventsStand = (story: Story) =>
  answer<Record<string, EventState>>(() => core.whereEventsStand(json(story)));

/** For every secret that has begun to come out, by the id of its event: the message that told
 * it, or null while it waits to be told. */
export const secretsTold = (story: Story) =>
  answer<Record<string, string | null>>(() => core.secretsTold(json(story)));

/** How long the story is as its events count, for one that is to come "some time". */
export const lengthForEvents = (story: Story) =>
  answer<number>(() => core.lengthForEvents(json(story)));

/** What day and time it is in the story. Null if no message has said it in words that
 * can be read. Only for the user's screen. */
export const timeInStory = (story: Story) =>
  answer<StoryTime | null>(() => core.timeInStory(json(story)));

/** What to ask the scene director besides, `most` questions at the most. */
export const watchFor = (story: Story, most: number) =>
  answer<Watched | null>(() => core.watchFor(json(story), most));

/** The id of a theme of "Ask me first" that the user should be asked about now, or null. One
 * at a time, and never while it is close or after a no. For the page only. */
export const closeAsks = (story: Story) => answer<string | null>(() => core.closeAsks(json(story)));

/**
 * The hint of a hidden wish for the reply that `voice` is about to write, or null. Set
 * it as `hint` of the scene, for that reply only, and store its id as `given` with the
 * reply. Ask only right before a reply to the user: never in a story that others play
 * in or are invited to, while the user only listens, or for a reply that is written
 * again.
 */
export const hintDue = (story: Story, voice: Audience) =>
  answer<DueHint | null>(() => core.hintDue(json(story), json(voice)));

/** The same for a reply that is written again, from the notes of the one before. */
export const hintAgain = (story: Story, notes: readonly HintNote[]) =>
  answer<DueHint | null>(() => core.hintAgain(json(story), json(notes)));

/** Every line about their taste that the user can pick, or that the app can notice. */
export const tasteOffers = () => answer<TasteOffer[]>(() => core.tasteOffers());

/**
 * What the reply that `voice` is about to write makes room for, or null. `lines` are
 * those that count for whom the user plays, and that the service of this voice may get.
 * Set it as `taste` of the scene, without its `cue` if the scene is not calm. Never ask
 * in a story that others play in or are invited to.
 */
export const tasteDue = (story: Story, lines: readonly TasteLine[], voice: Audience) =>
  answer<DueTaste | null>(() => core.tasteDue(json(story), json(lines), json(voice)));

/**
 * What to send to learn what the user enjoys, or null if it is not time to look. Ask
 * once, after the reply to one of their messages, and never in a story that others play
 * in or are invited to. `again` are the replies that they have had written again.
 */
export const askAboutTaste = (story: Story, again: readonly string[]) =>
  answer<{ instructions: string; question: string } | null>(() =>
    core.askAboutTaste(json(story), json(again)),
  );

/** The code of the one line that fits, or null. Only the user can make it count. */
export const readAboutTaste = (story: Story, reply: string) =>
  answer<string | null>(() => core.readAboutTaste(json(story), reply));

/**
 * What to send when the user presses "Surprise me". `scene` is `sceneFor` the voice
 * outside the story, so it holds every secret: only for the user's own story, and only
 * for a model that they let read it. `waiting` are the texts of the surprises that have
 * not begun yet.
 */
export const askToSurprise = (scene: Roleplay, room: Room, waiting: readonly string[]) =>
  answer<Prompt>(() => core.askToSurprise(json(scene), json(room), json(waiting)));

/**
 * Up to three things that could happen, each with a text of one line, or none if the
 * answer was of no use. Give it the same `waiting`, or one of those could come twice. Save
 * them covered, and never write them to a log.
 */
export const readSurprises = (reply: string, waiting: readonly string[]) =>
  answer<Surprise[]>(() => core.readSurprises(reply, json(waiting)));

/** How each wish of a persona stands in one story. Only for the user's screen. */
export const whereWishesStand = (
  persona: Piece,
  roleplay: SavedRoleplay,
  branch: readonly SavedMessage[],
) =>
  answer<[string, WishState][]>(() =>
    core.whereWishesStand(json(persona), json(roleplay), json(branch)),
  );

export const readTheWatched = (watched: Watched, answers: (number[] | null)[]) =>
  answer<Reached[]>(() => core.readTheWatched(json(watched), json(answers)));

/**
 * What to ask the scene director about the hints of a secret wish, or null. `isDue`
 * says that a hint waits for its moment. Never in one request with `watchFor` or
 * `askWhichLore`, and nothing of it may reach a voice.
 */
export const askAboutHints = (story: Story, isDue: boolean) =>
  answer<AboutHints | null>(() => core.askAboutHints(json(story), isDue));

/** Its notes go into the `hints` of the newest message. */
export const readAboutHints = (asked: AboutHints, answers: (number[] | null)[]) =>
  answer<HintsSeen>(() => core.readAboutHints(json(asked), json(answers)));

/**
 * What to ask the scene director's model so that it picks lore that fits, from a short
 * list. It holds only what everybody who is there may read and has heard, so one
 * answer serves every voice. Null if there is nothing to choose from. Send `state` and
 * `question` as they are, and make no reply wait for it.
 */
export const askWhichLore = (story: Story) =>
  answer<LoreQuestion | null>(() => core.askWhichLore(json(story)));

/** For the story's `chosen`. `likely` is the answer to its question, as `decide` gives it. */
export const readWhichLore = (question: LoreQuestion, likely: number[] | null) =>
  answer<string[]>(() => core.readWhichLore(json(question), json(likely)));

/**
 * Members off stage whom the last message calls for, by name or because it came
 * to their lore. Offer to bring in those of the second kind, and do not bring them
 * in by themselves. Only for the user's screen.
 */
export const arrivalsIn = (story: Story) =>
  answer<Arrival[]>(() => core.arrivalsIn(json(story)));

/** The same for a scene of cards. */
export const arrivals = (scene: Roleplay) => answer<Arrival[]>(() => core.arrivals(json(scene)));

/** The moods that the AI is told how to show. Any other word is told as it is. */
export const moodList = () => answer<MoodTemplate[]>(() => core.moodList());

/** Advice on how long each text of a piece should be. Asks no AI. */
export const textLengths = (piece: Piece) =>
  answer<TextLength[]>(() => core.textLengths(json(piece)));

/** For the box in which a story gets main instructions of its own. Store nothing while
 * they are the usual ones, so that the story keeps getting better ones. */
export const mainInstructions = (style: NarratorStyle) =>
  answer<MainInstructions>(() => core.mainInstructions(json(style)));

export const chooseModel = (settings: ModelSettings, available: ModelRef[]) =>
  answer<ModelChoice | null>(() => core.chooseModel(json(settings), json(available)));

/** Who would read the text if these models were used. Check before sending. */
export const readers = (models: ModelRef[], allowed: ServiceRef[]) =>
  answer<Readers>(() => core.readers(json(models), json(allowed)));

export interface Turn {
  speaker: Speaker;
  aim: Aim;
  room: Room;
}

/** The room to use with a model until the user sets something else. */
export const roomForModel = (context: number) =>
  answer<Room>(() => core.roomForModel(context));

/**
 * How much of the chat fits, and how much room is left for memories, the
 * Ledger and passages. Call it first, choose those, and then build the prompt.
 */
export const promptWindow = (scene: Roleplay, turn: Turn) =>
  answer<Window>(() => core.window(json(scene), json(turn)));

/**
 * The request for one turn. With the aim "suggest" it is for the user's own next
 * message: the speaker is whom they play, the scene is `sceneFor` that same one, and
 * `draft` in it holds what is in the message box. Put what comes back there, and
 * never send it.
 */
export const buildPrompt = (scene: Roleplay, turn: Turn) =>
  answer<Prompt>(() => core.buildPrompt(json(scene), json(turn)));

/**
 * Positions in the branch of the messages that may be sent to the model that
 * writes as `audience`. Every request that carries messages must choose them
 * with this or with `storyMessages`.
 */
export const messagesFor = (scene: Roleplay, audience: Audience) =>
  answer<number[]>(() => core.messagesFor(json(scene), json(audience)));

/**
 * The same for a request that is nobody's voice, such as memory or the
 * assistant: all of the story, and nothing said out of character.
 */
export const storyMessages = (scene: Roleplay) =>
  answer<number[]>(() => core.messagesFor(json(scene)));

/**
 * Who reads what the user says out of character, unless they choose. The voice
 * "outside" reads it in any case, and answers. How to store that answer is in
 * the prompt's `out_of_character`.
 */
export const messageReader = (scene: Roleplay) =>
  answer<MessageReader>(() => core.messageReader(json(scene)));

/** Whether the user's words sound as if they go somewhere, which may be nearby. */
export const goesSomewhere = (text: string) => core.goesSomewhere(text);

/**
 * The words, if the user typed `OOC:` or `((...))`. Only for the message box, at
 * the moment of sending. Never for text from an AI, a card or a library.
 */
export const typedOutOfCharacter = (text: string) => core.typedOutOfCharacter(text);

/**
 * Takes our own lines out of a story reply: the time and place, and who speaks
 * next. Takes the scene and speaker that the prompt was built from. `push`
 * returns the text to show so far, and `finish` must be called when the reply
 * ends or is stopped. Ask `takesBack` after each `push`: if it is true, all that was
 * returned before this piece were thoughts, and comes off the screen.
 *
 * `tired` holds what nobody may open with any more, as `tiredPhrase` gives it. It is read
 * only here, and is in no prompt. With an empty list nothing changes.
 */
export function readReply(scene: Roleplay, speaker: Speaker, tired: readonly string[]) {
  const reader = run(() => new core.ReplyReader(json(scene), json(speaker), [...tired]));
  return {
    push: (piece: string) => reader.push(piece),
    takesBack: () => reader.takesBack(),
    /** Whether tired words are held back until more is said. After a few seconds, call `letGo`. */
    waits: () => reader.waits(),
    /** The words that waited, as they were written. */
    letGo: () => reader.letGo(),
    finish: () => answer<ReplyEnd>(() => reader.finish()),
  };
}

/** What the lines of a reply open with and `readReply` could cut, as it is written there,
 * each once. `isOnePerson` where a character answered for themselves alone. */
export const openings = (reply: string, isOnePerson: boolean) => answer<string[]>(() => core.openings(reply, isOnePerson));

/** Words as they stand on the list, or why they can't. */
export const tiredPhrase = (typed: string) =>
  answer<TiredPhrase>(() => core.tiredPhrase(typed));

/** Whether two entries say the same. Capitals and signs do not count. */
export const sameTired = (one: string, two: string) => core.sameTired(one, two);

/** Cuts off a leading name, and anything written for someone else. */
export const tidyReply = (reply: string, speaker: string, others: string[]) =>
  core.tidyReply(reply, speaker, others);

/**
 * Asks an AI to describe the newest moment of a story for a picture. Send it only to
 * a service that may already read the story. Show the user what `readDescription`
 * finds and let them change it before a picture service gets it.
 *
 * `intimate` only if the user has switched that on for this picture. Throws
 * `{ age_needed: ids }` if somebody there has no stated age of 18 or over, and
 * "nothing_to_show" if there is nothing that everyone may know.
 */
export const pictureOfTheMoment = (story: Story, intimate: boolean) =>
  answer<PictureQuestion>(() => core.pictureOfTheMoment(json(story), intimate));

/** The same for where the story is now, without people. For a background. */
export const pictureOfThePlace = (story: Story) =>
  answer<PictureQuestion>(() => core.pictureOfThePlace(json(story)));

/**
 * The same for a portrait, or a picture of a place or a thing. `others` are all
 * the user's characters and personas: an intimate portrait is refused if the
 * page names one of them without a stated age of 18 or over.
 */
export const pictureOfAPiece = (piece: Piece, others: Piece[], intimate: boolean) =>
  answer<PictureQuestion>(() => core.pictureOfAPiece(json(piece), json(others), intimate));

/** Null if the answer holds no description. */
export const readDescription = (reply: string) => core.readDescription(reply) ?? null;

/**
 * Which of these characters and personas a description names, by id. The picture
 * service would learn the name, so point it out to the user, also after they have
 * changed the text. Never refuse because of it: "Rose" can be a flower.
 */
export const namedInADescription = (description: string, people: Piece[]) =>
  answer<string[]>(() => core.namedInADescription(description, json(people)));

/** Fills in `{{user}}` and the like, for a greeting that becomes a message. */
export const fillPlaceholders = (text: string, char: string, user: string, chatSeed: number) =>
  core.fillPlaceholders(text, char, user, chatSeed);

/** Belongs in the instructions of every request that can lead to story text. */
export const adultsRule = () => core.adultsRule();

export const estimateTokens = (text: string) => core.estimateTokens(text);

/** Fills in what an older record leaves out. Throws `bad_input` for a newer one. */
export const openPiece = (saved: unknown) => answer<Piece>(() => core.openPiece(json(saved)));
export const openBook = (saved: unknown) => answer<Book>(() => core.openBook(json(saved)));
export const openScene = (saved: unknown) => answer<Scene>(() => core.openScene(json(saved)));
export const openKind = (saved: unknown) => answer<Kind>(() => core.openKind(json(saved)));

/** How a built-in kind looks and what a new piece of it starts with. */
export const builtInKind = (kind: BuiltInKind) =>
  answer<BuiltInStart>(() => core.builtInKind(json(kind)));

/**
 * Where somebody lives, by their connections. In a story its map counts first, so give
 * the usual places there as `homes`.
 */
export const homeOf = (piece: Piece, homes: readonly MapHome[], pieces: readonly Piece[]) =>
  answer<Home | null>(() => core.homeOf(json(piece), json(homes), json(pieces)));

/** A new piece without a name. `kinds` are the user's own. */
export const newPiece = (kind: KindRef, kinds: readonly Kind[]) =>
  answer<Piece>(() => core.newPiece(json(kind), json(kinds), newId));

/**
 * `split` makes a section of each titled part of a long description. Check what
 * comes back before saving it: a file can hold more than a record may.
 */
export const characterFromCard = (card: Card, split: boolean) =>
  answer<ImportedCharacter>(() => core.characterFromCard(json(card), split, newId));

/** `name` is used if the file has none. */
export const bookFromLorebook = (book: Lorebook, name: string, split: boolean) =>
  answer<ImportedBook>(() => core.bookFromLorebook(json(book), name, split, newId));

/**
 * Sections for no AI, and ties to somebody who is not in the file, stay out, unless
 * `include` holds their ids. Show the user what was `left_out` and `ties_left_out`, and what is `only_here`: other programs do not find it.
 */
export const characterToCard = (piece: Piece, book: ImportedBook | undefined, include: string[]) =>
  answer<ExportedCard>(() =>
    core.characterToCard(
      json(piece),
      json(book ? [book.book, book.pieces] : null),
      json(include),
      newId,
    ),
  );

/** As `characterToCard`. */
export const bookToLorebook = ({ book, pieces }: ImportedBook, include: string[]) =>
  answer<ExportedBook>(() => core.bookToLorebook(json(book), json(pieces), json(include), newId));

/** Whether a text holds no characters that nobody can see. */
export const showsEverything = (text: string) => core.showsEverything(text);

export const checkBook = (book: Book) => run(() => core.checkBook(json(book)));

export const checkScene = (scene: Scene) => run(() => core.checkScene(json(scene)));

/**
 * The sections with a new text in one of them. Every change that an AI proposed
 * goes through here: it throws for a section that is locked, is gone or has
 * changed since.
 */
export const editSection = (sections: readonly Section[], edit: SectionEdit) =>
  answer<Section[]>(() => core.editSection(json(sections), json(edit)));

/** Throws if a character, a piece of lore or a persona cannot be saved as it is. */
export const checkPiece = (piece: Piece) => run(() => core.checkPiece(json(piece)));

/** Throws if a kind that the user made cannot be saved as it is. */
export const checkKind = (kind: Kind) => run(() => core.checkKind(json(kind)));

/** Throws if a published item breaks a rule. `pictures` is how many come with it. */
export const checkStory = (story: PublicStory, explicit: boolean, pictures: number) =>
  run(() => core.checkStory(json(story), explicit, pictures));

/**
 * A copy of the user's own, with new ids. Only for an item that has passed
 * `checkStory`. `creator` is the pen name, and `kinds` are the user's own.
 */
export const copyStory = (story: PublicStory, creator: string, kinds: Kind[]) =>
  answer<Copied>(() =>
    core.copyStory(json(story), creator, json(kinds), newId),
  );

/** What to publish, beside the lorebooks, or only those. */
export type ToPublish =
  | { character: Piece }
  | "lorebook"
  | { scene: [Scene, Piece[]] }
  | { story: [SavedRoleplay, Piece[]] };

/**
 * Makes the readable copy for the library. `books` are the lorebooks that the
 * user ticked, and `characters` are all of the user's. `numbers` are those that
 * came with the last revision. A tie to somebody who is not in the item stays out,
 * unless `ties` holds its id. Show the user what was `ties_left_out`.
 */
export const prepareItem = (
  what: ToPublish,
  books: readonly ImportedBook[],
  kinds: readonly Kind[],
  characters: readonly Piece[],
  numbers: Numbers = { given: {}, used: 0 },
  ties: readonly string[] = [],
) =>
  answer<Prepared>(() =>
    core.prepareItem(
      json(what),
      json(books.map(({ book, pieces }) => [book, pieces])),
      json(kinds),
      json(characters),
      json(ties),
      json(numbers),
    ),
  );

/** Throws the reason why the server would refuse it. */
export const checkPublish = (item: Publish) => run(() => core.checkPublish(json(item)));

/** Whether the library takes a pen name. Someone may still have it. */
export const penNameFits = (name: string) => core.penNameFits(name);

/** How the library spells a tag or theme, or undefined if it cannot. */
export const tidyLabel = (text: string) => core.tidyLabel(text);

/** What to share. Only what is in here can go along. */
export type ToShare =
  | { character: Piece }
  | "lorebook"
  | { scene: [Scene, Piece[]] }
  | {
      story: {
        story: SavedRoleplay;
        cast: Piece[];
        /** Those that are records of their own. */
        personas: Piece[];
        /** The branch on screen, oldest first. Empty unless the user ticked it. */
        messages: SavedMessage[];
        /** With what the user picked of them. */
        maps?: [WholeMaps, MapPick];
      };
    };

/**
 * A copy for one other person. `books` are the lorebooks that the user ticked,
 * and `characters` are all of the user's. Add the pictures, then call
 * `checkShare` and show all of it to the user before it is locked.
 */
export const makeShare = (
  what: ToShare,
  books: readonly ImportedBook[],
  kinds: readonly Kind[],
  characters: readonly Piece[],
  choice: ShareChoice,
  ties: readonly string[] = [],
) =>
  answer<Shared>(() =>
    core.makeShare(
      json(what),
      json(books.map(({ book, pieces }) => [book, pieces])),
      json(kinds),
      json(characters),
      json(ties),
      json(choice),
    ),
  );

/** What is kept about a share. Throws `bad_input` for a newer record. */
export const openKeptShare = (saved: unknown) =>
  answer<KeptShare>(() => core.openKeptShare(json(saved)));

/** Throws if a share may not be made or opened. Show what comes back first. */
export const checkShare = (share: Share) =>
  answer<ShareStatement>(() => core.checkShare(json(share)));

/** Only for a share that has passed `checkShare`. `persona` is the receiver's. */
export const copyShare = (share: Share, persona: Piece, kinds: readonly Kind[]) =>
  answer<CopiedShare>(() =>
    core.copyShare(
      json(share),
      json(persona),
      json(kinds),
      Date.now(),
      crypto.getRandomValues(new Uint32Array(1))[0]!,
      newId,
    ),
  );

// Several people in one story. The host's side takes `ids`: which new id each id
// in the host's records has in the shared story, for the cast, personas, messages
// and pictures. What has none stays behind. Never send `ids`, `of` or `persona`.

/** The people on stage who have not written since the newest reply, by id. */
export const yetToWrite = (scene: Roleplay) => answer<string[]>(() => core.yetToWrite(json(scene)));

/**
 * Whom a persona has met, by the host's ids. `messages` are the whole branch. Whoever
 * is in `behind.unseen` and is found here has spoken in front of a persona, so take
 * the mark off. Keep what was found before.
 */
export const metIn = (
  roleplay: SavedRoleplay,
  messages: readonly SavedMessage[],
  behind: Behind,
) => answer<string[]>(() => core.metIn(json(roleplay), json(messages), json(behind)));

/** The time and place that messages carry for the others, by message, where somebody
 * would miss some of it otherwise. `messages` are the whole branch. */
export const stampsToHear = (roleplay: SavedRoleplay, messages: readonly SavedMessage[]) =>
  answer<Record<string, Stamp>>(() => core.stampsToHear(json(roleplay), json(messages)));

/** The story without its cast. `messages` are the whole branch, the oldest first, and
 * `names` those of the cast and the personas, for `{{user}}` and the like. */
export const sharedStory = (
  roleplay: SavedRoleplay,
  messages: readonly SavedMessage[],
  opened: Opened,
  behind: Behind,
  ids: Ids,
  names: Readonly<Record<string, string>>,
) =>
  answer<TogetherStory>(() =>
    core.sharedStory(json(roleplay), json(messages), json(opened), json(behind), json(ids), json(names)),
  );

/** One of the cast or a persona, only once met or shown by the host. */
export const castOf = (
  piece: Piece,
  roleplay: SavedRoleplay,
  explicit: boolean,
  ids: Ids,
  names: Readonly<Record<string, string>>,
) =>
  answer<TogetherCast>(() =>
    core.castOf(json(piece), json(roleplay), explicit, json(ids), json(names)),
  );

/**
 * What the players get of the messages. `messages` are the whole branch, the oldest
 * first. `byHand` are those that the host shares although they would stay: an answer
 * of the AI's to the host, or a scene without any persona. Send each message once. If
 * the host edits it, make it again with the `ids` and `behind` of when it left.
 */
export const sharedMessages = (
  roleplay: SavedRoleplay,
  messages: readonly SavedMessage[],
  behind: Behind,
  byHand: readonly string[],
  ids: Ids,
) =>
  answer<SharedMessage[]>(() =>
    core.sharedMessages(json(roleplay), json(messages), json(behind), json(byHand), json(ids)),
  );

/** What leaves a player's browser of the persona they bring: no section for no AI. */
export const personaToSend = (piece: Piece, picture: string | null, explicit: boolean) =>
  answer<PlayerPersona>(() => core.personaToSend(json(piece), json(picture), explicit));

/** Refuses what does not fit. `given` is what came, not to be trusted. */
export const takePersona = (given: unknown, id: string, explicit: boolean) =>
  answer<Piece>(() => core.takePersona(json(given), json(id), explicit));

/** Call it before sending. */
export const checkPlayerMessage = (message: PlayerMessage) =>
  run(() => core.checkPlayerMessage(json(message)));

/**
 * A player's message, not to be trusted. `persona`, `name` and `present` are what
 * one's own records say, never what came with it.
 */
export const takeMessage = (
  given: unknown,
  persona: string,
  name: string,
  arrived: Arrived,
  present: Present,
) =>
  answer<SavedMessage>(() =>
    core.takeMessage(json(given), json(persona), name, json(arrived), json(present)),
  );

/**
 * What the "Go there" of a player's message does, from one's own records. `known` are
 * the places that this persona may know, names by the ids on the player's map.
 *
 * Null if it does not fit. Then the message stays where the group was, and nothing
 * says why. Never look whether a typed name is that of a hidden place.
 */
export const takeGoing = (
  going: Going,
  persona: string,
  roleplay: SavedRoleplay,
  known: Readonly<Record<string, string>>,
  ids: Ids,
) =>
  answer<Went | null>(() =>
    core.takeGoing(json(going), json(persona), json(roleplay), json(known), json(ids)),
  );

/** What a player's screen plays from, and what they keep a copy of. */
export const viewStory = (views: Views) => answer<ViewedStory>(() => core.viewStory(json(views)));

/**
 * The host's message on a player's screen, covered until `withNotes`. Refuse one from
 * a persona that is not the host's own.
 */
export const viewMessage = (message: TogetherMessage, arrived: Arrived) =>
  answer<SavedMessage>(() => core.viewMessage(json(message), json(arrived)));

/** Puts in what the host's browser worked out. `secret` are the player's own lines. */
export const withNotes = (
  message: SavedMessage,
  notes: TogetherNotes,
  secret: readonly LedgerChange[],
) => answer<SavedMessage>(() => core.withNotes(json(message), json(notes), json(secret)));

/** What a section belongs to: a character, some lore, or the story itself. */
export interface AboutSection {
  name: string;
  /** Null where only the user reads the line. */
  line: string | null;
  spoiler: boolean;
  /** All of them, the one to change included. */
  sections: readonly Section[];
}

/**
 * What to send for another text of one section. Holds only what everybody who
 * reads the section may know. Throws for one that is locked or for no AI.
 */
export const askForWording = (about: AboutSection, section: string, wish: string) =>
  answer<{ instructions: string; question: string }>(() =>
    core.askForWording(json(about), json(section), wish),
  );

/** The new text in what an AI answered, or undefined if there is none. */
export const readWording = (reply: string, title: string) => core.readWording(reply, title);

/** What a record of a story may hold, for the fields on a page. */
export const storyLimits = () => answer<StoryLimits>(() => core.storyLimits());

/**
 * What to send to have hints written for a secret wish. The only request that ever holds
 * the wish: the user has to say yes to it each time.
 */
export const askForHints = (wish: string, limits: readonly PlayerLimit[]) =>
  answer<{ instructions: string; question: string }>(() => core.askForHints(wish, json(limits)));

/** The hints in what an AI answered, from faint to plain. Null if there are too few. */
export const readHints = (reply: string) => answer<string[] | null>(() => core.readHints(reply));

// The group splits up. A group is the id of one in `elsewhere`, or null for the one on
// stage. The new ids are for the caller to make.

/**
 * The story as one group sees it, for every request to an AI and never to be saved.
 * What was made only from messages that it leaves out, such as memories and lines of the
 * Ledger, has to stay out as well. Null if there is no such group.
 */
export const asGroup = (
  roleplay: SavedRoleplay,
  branch: readonly SavedMessage[],
  group: string | null,
) => answer<GroupView | null>(() => core.asGroup(json(roleplay), json(branch), json(group)));

/**
 * The ids of the messages that a voice is told nothing of now, because only other groups
 * heard them. `roleplay` is what `asGroup` gives, and `branch` the whole one. For the
 * Ledger's `tell` and what memory gives a prompt.
 */
export const leftOut = (
  roleplay: SavedRoleplay,
  branch: readonly SavedMessage[],
  voice: Audience,
) =>
  // A long branch takes a while to hand over, and nothing is left out of a whole story.
  roleplay.elsewhere.length === 0
    ? []
    : answer<string[]>(() => core.leftOut(json(roleplay), json(branch), json(voice)));

/** The same for each group, for joining old summaries. Empty for a story that is whole. */
export const leftOutOfEach = (roleplay: SavedRoleplay, branch: readonly SavedMessage[]) =>
  roleplay.elsewhere.length === 0
    ? []
    : answer<string[][]>(() => core.leftOutOfEach(json(roleplay), json(branch)));

/**
 * "Stay here": this person was not there for the message after all. Save what comes back
 * for each message that was written on the way. Memory has to hear of it too, as the
 * action `unheard` with the ids of all of them.
 */
export const unheard = (message: SavedMessage, who: string) =>
  answer<SavedMessage>(() => core.unheard(json(message), json(who)));

/** These people leave their group for another place. */
export const splitGroup = (roleplay: SavedRoleplay, going: readonly string[], id: string) =>
  answer<SavedRoleplay>(() => core.splitGroup(json(roleplay), json(going), json(id)));

/** Two groups meet. `one` stays, unless the other is null, the one on stage. */
export const joinGroups = (roleplay: SavedRoleplay, one: string | null, other: string | null) =>
  answer<SavedRoleplay>(() => core.joinGroups(json(roleplay), json(one), json(other)));

/** The user plays a persona of theirs who is in another group. The one left gets `id`. */
export const playElsewhere = (roleplay: SavedRoleplay, persona: string, id: string) =>
  answer<SavedRoleplay>(() => core.playElsewhere(json(roleplay), json(persona), json(id)));

/** For going back: who was where after the last message of this branch. */
export const groupsAt = (roleplay: SavedRoleplay, branch: readonly SavedMessage[]) =>
  answer<SavedRoleplay>(() => core.groupsAt(json(roleplay), json(branch)));

/** The time and place that hold for a group, from the branch that `asGroup` gives. */
export const stampOf = (branch: readonly SavedMessage[]) =>
  answer<Stamp | null>(() => core.stampOf(json(branch)));

/** For each message the time and place that held for the group that heard it, by its
 * id. Empty for a story that never split. */
export const stampsHeld = (roleplay: SavedRoleplay, branch: readonly SavedMessage[]) =>
  answer<[string, Stamp][]>(() => core.stampsHeld(json(roleplay), json(branch)));
