import type { AiJob } from "../../protocol/AiJob";
import type { ModelPurpose } from "../../protocol/ModelPurpose";
import type { ModelRef } from "../../protocol/ModelRef";
import type { ModelTuning } from "../../protocol/ModelTuning";
import type { OfferedModel } from "../../protocol/OfferedModel";
import type { Tuning } from "../../protocol/Tuning";
import type { Data } from "../data";
import { listGlobalModels } from "./global";
import type { Target } from "./index";
import { Kept } from "./kept.svelte";
import type { ModelInfo } from "./own";
import { AiError, type Problem } from "./problem";
import type { OwnService } from "./service";
import { sameService } from "./stream";

/** What a `provider` record holds: a service with the models the user picked. */
export interface SavedService extends Omit<OwnService, "id" | "model"> {
  name: string;
  models: ModelInfo[];
}

/** `id` is the record's own. See `OwnService`. */
export type MyService = SavedService & Pick<OwnService, "id">;

/** The jobs beside the writing of the story. */
export type SideJob = Exclude<AiJob, "story">;

/**
 * What the user picked for the other jobs. Null: they want no model of its own for
 * it. Left out: they have not said, so what the admin begins with counts.
 */
interface Picks {
  keeper_model?: ModelRef | null;
  director_model?: ModelRef | null;
  background_model?: ModelRef | null;
  picture_model?: ModelRef | null;
}

const FIELDS = {
  keeper: "keeper_model",
  director: "director_model",
  background: "background_model",
  pictures: "picture_model",
} as const satisfies Record<SideJob, keyof Picks>;

/** What the `settings` record about AI holds. Other settings have their own records. */
interface Defaults extends Picks {
  about: "ai";
  default_model: ModelRef | null;
  /** How each model writes, where the user has set something. */
  tuned: ModelTuning[];
}

/** The parts of `Data` needed here. */
export type Records = Pick<Data, "list" | "save" | "remove" | "subscribe" | "problem">;

/** A model to pick, wherever one can be picked. */
export interface Choice {
  /** What to store. `service` is the target's `readerOf`. */
  ref: ModelRef;
  target: Target;
  name: string;
  /** The user's or the admin's name for who runs it. */
  service: string;
  /** How much it reads at once, if the service or the admin said so. */
  context_tokens: number | null;
}

/** The admin ticked it. Without the tick it says nothing, for they may not have looked it up. */
const isForExplicit = ({ target }: Pick<Choice, "target">): boolean =>
  "global" in target && target.global.explicit_allowed;

/** Goes behind the name of a model, wherever one is picked. It blocks nothing. */
export const permits = (choice: Pick<Choice, "target">): string =>
  isForExplicit(choice) ? ", explicit stories allowed" : "";

/** A model in a list to pick from. */
export const labelOf = (choice: Pick<Choice, "target" | "name" | "service">): string =>
  `${choice.name}, ${choice.service}${permits(choice)}`;

/**
 * Every model the user can use: those of their own services and those the admin
 * offers. Stays in step with other tabs and devices until `close`.
 */
export class Models {
  services: readonly MyService[] = $state.raw([]);
  offered: readonly OfferedModel[] = $state.raw([]);
  /** Services saved here that this browser cannot open. */
  unreadable = $state(0);
  /** Why the models of the admin are missing. */
  offerProblem: Problem | null = $state(null);
  /** The admin's models have arrived. */
  private hasOffer = $state(false);
  /** The last change is not kept. */
  unsaved = $state(false);
  /** What is saved has been read. Change nothing before that. */
  ready = $state(false);

  /** The vault locked, or another tab signed out. Everything is gone from here. */
  closed = $state(false);

  private chosen: ModelRef | null = $state.raw(null);
  private picks: Picks = $state.raw({});
  private tuned: readonly ModelTuning[] = $state.raw([]);
  private defaultsId: string | undefined;
  private changes = 0;
  /** One after the other, or an earlier state could replace a later one. */
  private queue: Promise<void> = Promise.resolve();
  private readonly offer: Promise<void>;
  private readonly unsubscribe: () => void;

  /** The models that write. */
  readonly choices: readonly Choice[] = $derived(this.all("chat"));
  /** The models that only direct scenes, for `decide`. */
  readonly deciders: readonly Choice[] = $derived(this.all("decisions"));
  /** The models that make pictures, for `makePicture`. */
  readonly painters: readonly Choice[] = $derived(this.all("pictures"));

  /** The models that read aloud, for `speak`. */
  readonly speakers: readonly Choice[] = $derived(this.all("speech"));

  /**
   * The model for everything without a choice of its own. A model that was
   * chosen and is gone is not replaced: that is for the user to do.
   */
  readonly default: ModelRef | null = $derived.by(() => {
    const { chosen } = this;
    if (!chosen) return (this.beginning("story") ?? this.choices[0])?.ref ?? null;
    // Only one that writes, or every reply would fail.
    return this.choices.find(({ ref }) => sameModel(ref, chosen))?.ref ?? null;
  });

  /** The model that was picked for the assistant and is there. Null: it uses the default. */
  readonly keeper: ModelRef | null = $derived(this.forJob("keeper")?.ref ?? null);

  constructor(private readonly records: Records) {
    this.unsubscribe = records.subscribe((changes) => {
      if (records.problem === "closed") return this.forget();
      const ours = ({ collection }: { collection: string }) =>
        collection === "provider" || collection === "settings";
      if (changes.some(ours)) this.inTurn(() => this.read());
    });
    this.inTurn(() => this.read());
    this.offer = listGlobalModels().then(
      (models) => {
        this.offered = models;
        this.hasOffer = true;
      },
      (thrown: unknown) => {
        this.offerProblem = thrown instanceof AiError ? thrown.problem : "service_failed";
      },
    );
  }

  /** Models that can do this now. */
  private all(purpose: ModelPurpose): Choice[] {
    const fits = (model: { purpose?: ModelPurpose }) => (model.purpose ?? "chat") === purpose;
    const own = this.services.flatMap((service) =>
      service.models
        .filter(fits)
        .filter(isReady(service))
        .map((model) => ({
          ref: { service: { own: service.id }, model: model.id },
          target: { own: ownTarget(service, model.id) },
          context_tokens: model.context_tokens,
          name: model.name,
          service: service.name,
        })),
    );
    const offered = this.offered.filter(fits).map((model) => ({
      ref: { service: { global: model.reader }, model: model.id },
      target: { global: model },
      context_tokens: model.context_tokens,
      name: model.name,
      service: model.service_name,
    }));
    return [...own, ...offered];
  }

  /** The service just added for the stories, what was the default then, and what is now. */
  private wish: { service: string; before: ModelRef | null; now: ModelRef | null } | undefined;

  private keeping: Kept | undefined;
  /** Settings under a name. Read once somebody looks at how a model writes. */
  get kept(): Kept {
    return (this.keeping ??= new Kept(this.records));
  }

  /** Ends when what is saved and what the admin offers has been read, or could not be. */
  async settled(): Promise<void> {
    await this.offer;
    await this.queue;
  }

  close(): void {
    this.keeping?.close();
    this.unsubscribe();
  }

  private forget(): void {
    this.close();
    this.closed = true;
    this.services = [];
    this.chosen = null;
    this.wish = undefined;
    this.picks = {};
    this.tuned = [];
  }

  /** The models that can do this job. */
  suitedTo(job: AiJob): readonly Choice[] {
    if (job === "pictures") return this.painters;
    return job === "director" ? [...this.deciders, ...this.choices] : this.choices;
  }

  /** What the admin has a job begin with. The user has not picked it, so say whose choice it is. */
  beginning(job: AiJob): Choice | undefined {
    // The assistant sends the first message without asking. Whoever picked a default
    // model trusts that one, and the admin must not move their questions elsewhere.
    if (job === "keeper" && this.chosen) return undefined;
    const known = this.offered.find(({ starts_as }) => starts_as.includes(job));
    if (!known) return undefined;
    return this.suitedTo(job).find(({ target }) => "global" in target && target.global === known);
  }

  /** Whether a model that is missing here is really gone. */
  get isWhole(): boolean {
    return this.ready && this.hasOffer;
  }

  /** What the user picked to write the stories, if they have. */
  get chosenDefault(): ModelRef | undefined {
    return this.chosen ?? undefined;
  }

  /** What the user picked for a job, null for no model of its own, or undefined. */
  pickedFor(job: SideJob): ModelRef | null | undefined {
    return this.picks[FIELDS[job]];
  }

  /** What is to do a job, also when it is gone. Null: no model of its own. */
  wantedFor(job: SideJob): ModelRef | null {
    const picked = this.pickedFor(job);
    return picked === undefined ? (this.beginning(job)?.ref ?? null) : picked;
  }

  /**
   * The scene director that a new story takes along. Without a connection the story
   * begins without the admin's, and one can be picked there.
   */
  async directorForNew(): Promise<ModelRef | null> {
    await Promise.race([this.settled(), new Promise((resolve) => setTimeout(resolve, 2000))]);
    return this.wantedFor("director");
  }

  /**
   * The model for a job, unless the story has its own. Undefined if there is none:
   * then the job is left out, or the story's own model does it. A model that was
   * picked and is gone is not replaced. This allows no service to read a story.
   */
  forJob(job: SideJob): Choice | undefined {
    const wanted = this.wantedFor(job);
    return this.suitedTo(job).find(({ ref }) => wanted && sameModel(ref, wanted));
  }

  /** The model that was stored, unless it is gone or its service has moved. */
  find(ref: ModelRef): Choice | undefined {
    const same = (choice: Choice) => sameModel(choice.ref, ref);
    return [...this.choices, ...this.deciders, ...this.painters, ...this.speakers].find(same);
  }

  /**
   * Adds a service that the user wants for their stories. Its first model that writes
   * becomes the default, also in place of the admin's beginning. Often the models are
   * picked only after this, so the default follows them until this store closes or
   * somebody picks another one.
   */
  addForStories(service: MyService): void {
    this.wish = { service: service.id, before: this.chosen, now: this.chosen };
    this.put(service);
  }

  /** Whether the default is up to the service that was added for the stories. */
  private follows({ id, models }: MyService): boolean {
    const { wish } = this;
    if (wish?.service !== id) return false;
    if (!sameChoice(this.chosen, wish.now)) {
      // Picked in another tab since.
      this.wish = undefined;
      return false;
    }
    const first = models.find(writes);
    this.fulfil(first ? { service: { own: id }, model: first.id } : wish.before);
    return true;
  }

  private fulfil(next: ModelRef | null): void {
    if (this.wish) this.wish.now = next;
    if (!sameChoice(this.chosen, next)) this.choose(next);
  }

  /**
   * Adds a service, or replaces the one with the same id. Anything that brings
   * services in goes through here. Another address or format needs `move`, because
   * roleplays allow an id and never see the address.
   */
  put(service: MyService): void {
    const before = this.default;
    this.show(service);
    this.change(() => this.write(service));
    // One that writes nothing is no reason to settle who writes.
    if (this.follows(service) || !service.models.some(writes)) return;
    // Otherwise the next service could become the default by its name alone.
    const first = before ?? this.default;
    if (this.ready && !this.chosen && !this.beginning("story") && first) this.setDefault(first);
  }

  private show(service: MyService): void {
    const known = this.services.find(({ id }) => id === service.id);
    if (known && (known.base_url !== service.base_url || known.kind !== service.kind)) {
      throw new TypeError("A service with another address needs another id");
    }
    this.services = known
      ? this.services.map((other) => (other.id === service.id ? service : other))
      : [...this.services, service].sort(byName);
  }

  private write({ id, ...content }: MyService): Promise<string> {
    return this.records.save({ id, collection: "provider", content });
  }

  /**
   * Replaces a service by one at another address. That one has a new id, so every
   * roleplay asks before it may read there, and asks for a model again. What the
   * user has set for its models goes along.
   */
  move(from: string, to: MyService): void {
    const old = { own: from };
    const follow = (ref: ModelRef): ModelRef =>
      sameService(ref.service, old) ? { service: { own: to.id }, model: ref.model } : ref;
    const named = this.names(from);
    this.show(to);
    this.services = this.services.filter(({ id }) => id !== from);
    this.chosen &&= follow(this.chosen);
    if (this.wish?.service === from) {
      const { before, now } = this.wish;
      this.wish = { service: to.id, before, now: now && follow(now) };
    }
    const picks = Object.entries(this.picks) as [keyof Picks, ModelRef | null][];
    this.picks = Object.fromEntries(picks.map(([field, ref]) => [field, ref && follow(ref)]));
    this.tuned = this.tuned.map((one) => ({ ...one, model: follow(one.model) }));
    const defaults = this.defaults();
    this.change(async () => {
      // In this order, so that a failure never leaves the user with neither.
      await this.write(to);
      if (named) await this.writeDefaults(defaults);
      await this.records.remove(from);
    });
  }

  remove(id: string): void {
    const kept = this.tuned.filter(({ model }) => !sameService(model.service, { own: id }));
    const fewer = kept.length < this.tuned.length;
    this.services = this.services.filter((service) => service.id !== id);
    this.tuned = kept;
    const { wish } = this;
    // Added a moment ago and taken away again, so what was the default before is it again.
    const undone = wish?.service === id && sameChoice(this.chosen, wish.now);
    if (undone) this.chosen = wish.before;
    if (wish?.service === id) this.wish = undefined;
    const defaults = this.defaults();
    this.change(async () => {
      await this.records.remove(id);
      if (fewer || undone) await this.writeDefaults(defaults);
    });
  }

  /** Null takes the choice back, so that the admin's beginning counts again. */
  setDefault(ref: ModelRef | null): void {
    this.wish = undefined;
    this.choose(ref);
  }

  private choose(ref: ModelRef | null): void {
    this.chosen = ref;
    const defaults = this.defaults();
    this.change(() => this.writeDefaults(defaults));
  }

  /** Null: the assistant uses the default model. */
  setKeeper(ref: ModelRef | null): void {
    this.pick("keeper", ref);
  }

  /** Undefined takes the choice back, so that the admin's beginning counts again. */
  pick(job: SideJob, ref: ModelRef | null | undefined): void {
    if (this.closed) return;
    const { [FIELDS[job]]: _, ...others } = this.picks;
    this.picks = ref === undefined ? others : { ...others, [FIELDS[job]]: ref };
    const defaults = this.defaults();
    this.change(() => this.writeDefaults(defaults));
  }

  /** What the user has set for a model, for the engine's `settingsFor`. */
  tuningOf(ref: ModelRef): Tuning | null {
    return this.tuned.find(({ model }) => sameModel(model, ref))?.settings ?? null;
  }

  /** The core's `checkSettings` says first whether they may be saved. An empty one takes the entry away. */
  tune(ref: ModelRef, settings: Tuning): void {
    // The last change of a screen that the lock has just taken away.
    if (this.closed) return;
    const others = this.tuned.filter(({ model }) => !sameModel(model, ref));
    const empty = Object.keys(settings).length === 0;
    this.tuned = empty ? others : [...others, { model: ref, settings }];
    const defaults = this.defaults();
    this.change(() => this.writeDefaults(defaults));
  }

  /** Whether the settings say something about a service. */
  private names(service: string): boolean {
    const refs = [this.chosen, ...Object.values(this.picks), ...this.tuned.map(({ model }) => model)];
    return refs.some((ref) => ref && sameService(ref.service, { own: service }));
  }

  private defaults(): Defaults {
    return { about: "ai", default_model: this.chosen, ...this.picks, tuned: [...this.tuned] };
  }

  private writeDefaults(content: Defaults): Promise<string> {
    this.defaultsId ??= crypto.randomUUID();
    return this.records.save({ id: this.defaultsId, collection: "settings", content });
  }

  private change(work: () => Promise<unknown>): void {
    this.changes += 1;
    this.unsaved = false;
    this.inTurn(work);
  }

  private inTurn(work: () => Promise<unknown>): void {
    this.queue = this.queue.then(work).then(
      () => {},
      () => {
        this.unsaved = true;
      },
    );
  }

  private async read(): Promise<void> {
    const before = this.changes;
    const [providers, settings] = await Promise.all([
      this.records.list<SavedService>("provider"),
      this.records.list<Partial<Defaults>>("settings"),
    ]);
    if (this.closed) return;
    this.ready = true;
    // Something changed here since. Saving that leads to the next look.
    if (before !== this.changes) return;
    const open = providers.filter((item) => item.state === "open");
    this.services = open.map(({ id, content }) => ({ ...content, id })).sort(byName);
    this.unreadable = providers.length - open.length;
    // Two devices can each have made one. Both then use the same of the two.
    const defaults = settings
      .filter((item) => item.state === "open")
      .filter((item) => item.content.about === "ai")
      .sort((a, b) => (a.id < b.id ? -1 : 1))[0];
    this.defaultsId = defaults?.id ?? this.defaultsId;
    this.chosen = defaults?.content.default_model ?? null;
    // Only what is there, or a field that was never set would look like a choice.
    const fields = Object.values(FIELDS).filter((field) => defaults?.content[field] !== undefined);
    this.picks = Object.fromEntries(fields.map((field) => [field, defaults!.content[field]]));
    this.tuned = defaults?.content.tuned ?? [];
  }
}

const writes = ({ purpose }: ModelInfo) => (purpose ?? "chat") === "chat";

/** ComfyUI makes nothing until someone has pasted a workflow. */
const isReady = (service: MyService) => (model: ModelInfo) =>
  service.kind !== "comfyui" || !!model.picture_setup?.workflow;

/** One model of a service, as `stream` and the rest take it. */
export function ownTarget(service: MyService, model: string): OwnService {
  const { id, kind, base_url, key, no_retention, through } = service;
  const setup = service.models.find(({ id }) => id === model)?.picture_setup;
  const target: OwnService = { id, kind, base_url, key, no_retention, model };
  if (through) target.through = through;
  return setup ? { ...target, picture_setup: setup } : target;
}

export const sameModel = (a: ModelRef, b: ModelRef) =>
  sameService(a.service, b.service) && a.model === b.model;

const sameChoice = (a: ModelRef | null, b: ModelRef | null) => (a && b ? sameModel(a, b) : a === b);

const byName = (a: MyService, b: MyService) =>
  a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1);
