import type { ServiceRef } from "../../protocol/ServiceRef";
import type { ToolCall } from "../../protocol/ToolCall";
import type { ToolDefinition } from "../../protocol/ToolDefinition";
import { sameService } from "../ai";
import { address, type Screen } from "../shell/address";
import { isTopic, TOPICS } from "./help";
import { find } from "./search";
import {
  kindForAi,
  lineForAi,
  sectionsForAi,
  type Thing,
  type ThingKind,
  type Things,
} from "./things";

/** What the person is asked before something goes to the AI service. */
export interface Question {
  things: readonly Thing[];
  /** Only the names and lines, as a list of what was found. */
  onlyNames: boolean;
  /** Some of it is from a story that this service was never allowed to read. */
  newReader: boolean;
  /** The conversation holds text that somebody else may have written. */
  fromOutside: boolean;
}

/** What a search found, for the screen. */
export interface Found {
  thing: Thing;
  /** The service may not read it. The AI was not told that it exists. */
  keptBack: boolean;
}

export interface Link {
  label: string;
  href: string;
}

export interface DeskOptions {
  things: Things;
  /** The screens this app has. */
  has: (screen: Screen["name"]) => boolean;
  /** Asks the person. Only their own press may answer yes. */
  ask: (question: Question) => Promise<boolean>;
  showFound: (found: readonly Found[]) => unknown;
  showLink: (link: Link) => unknown;
}

/** The most things that one search names. */
const MOST_FOUND = 12;
const MOST_KEPT_BACK = 5;
/** Characters of a thing that go out at once. */
const PAGE = 12_000;

const KINDS: Record<string, readonly ThingKind[]> = {
  any: ["character", "persona", "lore", "lorebook", "scene", "chat"],
  character: ["character"],
  persona: ["persona"],
  lore: ["lore"],
  lorebook: ["lorebook"],
  scene: ["scene"],
  story: ["chat"],
};

const tool = (
  name: string,
  description: string,
  properties: Record<string, object>,
  required: string[],
): ToolDefinition => ({ name, description, parameters: { type: "object", properties, required } });

/**
 * All that the assistant can do. There is no tool to publish, delete, spend, or
 * to change security, AI services or keys, and none may be added.
 */
export const TOOLS: readonly ToolDefinition[] = [
  tool(
    "search",
    "Looks for the person's own characters, personas, lore, lorebooks, scenes and stories. Returns a name, a line and a ref for each. The person sees the list too, and may see more than you are told.",
    {
      words: {
        type: "string",
        description: "Words to look for, such as a name, a role or a trait. Empty lists everything.",
      },
      kind: { type: "string", enum: Object.keys(KINDS) },
    },
    ["words"],
  ),
  tool(
    "read",
    "Reads one thing by its ref. Long ones come in pages. Page 1 of a story has its newest messages, and later pages have older ones.",
    { ref: { type: "string" }, page: { type: "integer" } },
    ["ref"],
  ),
  tool(
    "open",
    "Puts a button on the person's screen that opens a page of the app, or a story or scene by its ref.",
    {
      page: {
        type: "string",
        enum: ["start", "collection", "services", "settings", "play", "write", "begin"],
        description:
          "start: all stories. services: AI services. play and write need the ref of a story, begin that of a scene.",
      },
      ref: { type: "string" },
    },
    ["page"],
  ),
  tool(
    "explain",
    "How this app works. Use it before you answer a question about the app.",
    { topic: { type: "string", enum: Object.keys(TOPICS) } },
    ["topic"],
  ),
];

/** The same whether nothing was found or the person said no, so that no AI can
 * find out by asking whether something is there. */
const NOTHING = { found: [], note: "Nothing to tell you about." };
const problem = (text: string) => ({ problem: text });

/**
 * Runs the tools of one conversation and holds all rules about what may go to
 * an AI service. Nothing here trusts the model: what it asks for may come from a
 * trick in somebody's character card.
 */
export class Desk {
  /** The AI knows things only by these, and only those it was told of. */
  private readonly refs = new Map<string, string>();
  /** What the conversation holds something of, as it was then. */
  private readonly sources = new Map<string, Thing>();
  /** What the person let it read in full. */
  private readonly opened = new Set<string>();
  /** Yes to things that are not a story counts for this conversation only. */
  private readonly allowed: { thing: string; service: ServiceRef }[] = [];
  /** What the person said no to since they last wrote. */
  private readonly refused = new Set<string>();
  /** It holds text that somebody else may have written. Never false again. */
  private outside = false;

  constructor(private readonly options: DeskOptions) {}

  /** The person wrote something. A no from before no longer counts. */
  begin(): void {
    this.refused.clear();
  }

  /** What to tell the AI about the page that is open. No names. */
  async where(screen: Screen): Promise<string> {
    const id = "story" in screen ? screen.story : "scene" in screen ? screen.scene : undefined;
    if (!id) return `Open page: ${screen.name}`;
    await this.options.things.ready();
    const thing = this.options.things.get(id);
    return thing ? `Open page: ${screen.name}, ref ${this.refOf(thing)}` : `Open page: ${screen.name}`;
  }

  /**
   * Whether everything that the conversation holds may go to this service. Asks
   * if not. Call it before every request, because the person can pick another
   * model or take a story's permission back at any time.
   */
  async mayContinue(service: ServiceRef): Promise<boolean> {
    const { things } = this.options;
    await things.ready();
    const now = [...this.sources].map(([id, then]) => things.get(id) ?? then);
    const missing = now.filter((thing) => !this.mayGoTo(thing, service));
    if (!missing.length) return true;
    return this.askFor(missing, service, false);
  }

  /** The person hands a thing over, so nothing asks again. Returns its ref. */
  async handOver(id: string, service: ServiceRef): Promise<string | undefined> {
    await this.options.things.ready();
    const thing = this.options.things.get(id);
    if (!thing || this.options.things.isSpoiler(thing)) return undefined;
    await this.allow([thing], service);
    this.opened.add(id);
    // The message that says so names it, whether or not the AI then reads it.
    this.take(thing);
    return this.refOf(thing);
  }

  /** The answer for the AI. Throws only if the conversation ended. */
  async run(call: ToolCall, service: ServiceRef): Promise<string> {
    const wanted = argumentsOf(call.arguments);
    if (!wanted) return JSON.stringify(problem("The arguments are not a JSON object."));
    const result = await this.pick(call.name, wanted, service);
    return JSON.stringify(result);
  }

  private pick(name: string, wanted: Record<string, unknown>, service: ServiceRef) {
    switch (name) {
      case "search":
        return this.search(wanted, service);
      case "read":
        return this.read(wanted, service);
      case "open":
        return this.open(wanted);
      case "explain":
        return isTopic(wanted.topic) ? { text: TOPICS[wanted.topic] } : problem("No such topic.");
      default:
        return problem("There is no such tool.");
    }
  }

  // The tools

  private async search(wanted: Record<string, unknown>, service: ServiceRef): Promise<object> {
    const { things, showFound } = this.options;
    const words = typeof wanted.words === "string" ? wanted.words.slice(0, 200) : "";
    const kind = typeof wanted.kind === "string" && Object.hasOwn(KINDS, wanted.kind) ? wanted.kind : "any";
    await things.ready();
    const among = things
      .list()
      .filter((one) => KINDS[kind]!.includes(one.collection) && !things.isSpoiler(one));
    const all = find(among, (one) => things.kindOf(one), words);
    const free = all.filter((one) => this.mayGoTo(one, service));
    const told = free.slice(0, MOST_FOUND);
    const back = all.filter((one) => !free.includes(one)).slice(0, MOST_KEPT_BACK);
    showFound([
      ...told.map((thing) => ({ thing, keptBack: false })),
      ...back.map((thing) => ({ thing, keptBack: true })),
    ]);
    if (!told.length) return NOTHING;
    if (this.outside && !(await this.askFor(told, service, true))) return NOTHING;
    for (const thing of told) this.take(thing, true);
    return {
      found: told.map((thing) => this.lineOf(thing)),
      ...(free.length > told.length ? { more: free.length - told.length } : {}),
    };
  }

  private async read(wanted: Record<string, unknown>, service: ServiceRef): Promise<object> {
    const { things } = this.options;
    const id = typeof wanted.ref === "string" ? this.refs.get(wanted.ref) : undefined;
    if (!id) return problem("No such ref. Search first.");
    await things.ready();
    const known = things.get(id);
    if (!known || things.isSpoiler(known)) return problem("It is not there any more.");
    const needsYes = !this.mayGoTo(known, service) || (this.outside && !this.opened.has(id));
    if (needsYes && !(await this.askFor([known], service, false))) {
      return problem("The person did not let you read it. Go on without it.");
    }
    // It may have changed while the question was open.
    await things.ready();
    const thing = things.get(id);
    if (!thing || things.isSpoiler(thing) || !this.mayGoTo(thing, service)) {
      return problem("It is not there any more.");
    }
    this.opened.add(id);
    this.take(thing);
    const pages = await this.pagesOf(thing, service);
    const page = Number.isInteger(wanted.page) ? Math.max(1, wanted.page as number) : 1;
    const text = pages[page - 1];
    if (text === undefined) return problem(`It has ${pages.length} pages.`);
    return { ...this.lineOf(thing), page, pages: pages.length, text };
  }

  private open(wanted: Record<string, unknown>): object {
    const { things, has, showLink } = this.options;
    const id = typeof wanted.ref === "string" ? this.refs.get(wanted.ref) : undefined;
    const thing = id ? things.get(id) : undefined;
    const link = linkTo(wanted.page, thing);
    if (!link) return problem("There is no such page, or it needs another ref.");
    if (!has(link.screen)) return problem("This app does not have that page yet.");
    showLink({ label: link.label, href: link.href });
    return { done: "The person sees a button that opens it." };
  }

  // What goes out

  private refOf(thing: Thing): string {
    for (const [ref, id] of this.refs) if (id === thing.id) return ref;
    const ref = `${thing.collection === "chat" ? "story" : thing.collection}-${this.refs.size + 1}`;
    this.refs.set(ref, thing.id);
    return ref;
  }

  private lineOf(thing: Thing): object {
    const line = lineForAi(thing);
    return {
      ref: this.refOf(thing),
      kind: kindForAi(thing),
      name: thing.name,
      ...(line ? { line } : {}),
    };
  }

  /** Text of this thing goes to the AI from here on. */
  private take(thing: Thing, onlyName = false): void {
    this.sources.set(thing.id, thing);
    this.outside ||= this.options.things.isFromOutside(thing, onlyName);
  }

  /** Those of a list inside another thing that may be named along with it. */
  private named(ids: readonly string[], service: ServiceRef): object[] {
    return ids.flatMap((id) => {
      const thing = this.options.things.get(id);
      if (!thing || this.options.things.isSpoiler(thing) || !this.mayGoTo(thing, service)) return [];
      this.take(thing);
      return [this.lineOf(thing)];
    });
  }

  private async pagesOf(thing: Thing, service: ServiceRef): Promise<string[]> {
    const { things } = this.options;
    const parts: string[] = sectionsForAi(thing).map(
      ({ title, text, locked }) => `## ${title}${locked ? " (locked)" : ""}\n${text}`,
    );
    const list = (title: string, ids: readonly string[]) => {
      const names = this.named(ids, service);
      if (names.length) parts.push(`## ${title}\n${names.map((one) => JSON.stringify(one)).join("\n")}`);
    };
    const { content } = thing;
    if ("tags" in content && content.tags.length) parts.unshift(`Tags: ${content.tags.join(", ")}`);
    if ("voice" in content && "kind" in content) {
      if (content.age !== null) parts.unshift(`Age: ${content.age}`);
      if (content.voice?.examples) parts.push(`## Example lines\n${content.voice.examples}`);
      for (const { title, text } of content.voice?.openings ?? []) {
        parts.push(`## Opening ${title}\n${text}`);
      }
      const { any } = content.usage.words;
      if (any.length) parts.push(`## Trigger words\n${any.join(", ")}`);
    }
    if (thing.collection === "lorebook") {
      list("Lore in it", things.of("lore").flatMap((one) => (one.book === thing.id ? [one.id] : [])));
    }
    if (thing.collection === "scene" || thing.collection === "chat") {
      list("Cast", thing.content.cast.map(({ piece }) => piece));
      list("Lorebooks", thing.content.books);
    }
    if (thing.collection === "scene") {
      for (const { title, text } of thing.content.openings) parts.push(`## Opening ${title}\n${text}`);
    }
    if (thing.collection !== "chat") return cut(parts.join("\n\n"));
    list("Played by the person", thing.content.personas.map(({ id }) => id));
    const messages = (await things.messagesOf(thing.content)).map(
      ({ name, text }) => `${name || "Narrator"}: ${text}`,
    );
    const [first = "", ...more] = cut(parts.join("\n\n"));
    const [newest, ...older] = newestFirst(messages);
    return [newest ? `${first}\n\n## Newest messages\n${newest}` : first, ...older, ...more];
  }

  // Asking

  private mayGoTo(thing: Thing, service: ServiceRef): boolean {
    return (
      this.options.things.mayGoTo(thing, service) ||
      this.allowed.some((one) => one.thing === thing.id && sameService(one.service, service))
    );
  }

  private async askFor(
    things: readonly Thing[],
    service: ServiceRef,
    onlyNames: boolean,
  ): Promise<boolean> {
    // Or a trick could go on asking until somebody presses the wrong button.
    if (things.some(({ id }) => this.refused.has(id))) return false;
    const newReader = things.some((thing) => !this.mayGoTo(thing, service));
    const question = { things, onlyNames, newReader, fromOutside: this.outside };
    if (!(await this.options.ask(question))) {
      for (const { id } of things) this.refused.add(id);
      return false;
    }
    await this.allow(things, service);
    return true;
  }

  private async allow(things: readonly Thing[], service: ServiceRef): Promise<void> {
    for (const thing of things) {
      if (this.mayGoTo(thing, service)) continue;
      // A story remembers who may read it. Taking that back must work here too.
      const isKept = thing.collection === "chat" && this.options.things.get(thing.id);
      if (isKept) await this.options.things.allow(thing.id, service);
      else this.allowed.push({ thing: thing.id, service });
    }
    await this.options.things.ready();
  }
}

function argumentsOf(text: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(text || "{}");
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

/** Only pages of this app, by name. An address is never taken from anywhere. */
function linkTo(
  page: unknown,
  thing: Thing | undefined,
): (Link & { screen: Screen["name"] }) | undefined {
  switch (page) {
    case "start":
      return { screen: page, label: "Your stories", href: address.start };
    case "collection":
      return { screen: page, label: "Your collection", href: address.collection };
    case "services":
      return { screen: page, label: "AI services", href: address.services };
    case "settings":
      return { screen: page, label: "Settings", href: address.settings };
    case "play":
    case "write": {
      if (thing?.collection !== "chat") return undefined;
      const label = `${page === "play" ? "Play" : "Open the page of"} ${thing.name || "the story"}`;
      return { screen: page, label, href: address[page](thing.id) };
    }
    case "begin":
      if (thing?.collection !== "scene") return undefined;
      return { screen: page, label: `Begin ${thing.name || "the scene"}`, href: address.begin(thing.id) };
    default:
      return undefined;
  }
}

/** In pages. Never empty, and never through the middle of a character. */
function cut(text: string): string[] {
  const letters = [...text];
  const pages: string[] = [];
  for (let at = 0; at < letters.length; at += PAGE) pages.push(letters.slice(at, at + PAGE).join(""));
  return pages.length ? pages : [""];
}

/** Pages of messages, the newest page first and each in reading order. */
function newestFirst(messages: readonly string[]): string[] {
  const pages: string[] = [];
  let page: string[] = [];
  let size = 0;
  for (const message of messages.toReversed()) {
    const [text = ""] = cut(message);
    if (size && size + text.length > PAGE) {
      pages.push(page.reverse().join("\n\n"));
      [page, size] = [[], 0];
    }
    page.push(text);
    size += text.length;
  }
  return page.length ? [...pages, page.reverse().join("\n\n")] : pages;
}
