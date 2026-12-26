<script lang="ts" module>
  import type { Piece } from "../../protocol/Piece";
  import type { ServiceRef } from "../../protocol/ServiceRef";

  /** What the picture is of. */
  export interface Subject {
    /** Such as "A picture for Ilse". */
    title: string;
    /** A person stands in an arch, and a place or a moment in a rectangle. */
    shape: "arch" | "wide";
    /** The picture it has now. */
    now?: string;
    /** Has an AI that writes describe it. Throws `NotAdjusted` with the reason.
     * Leave it out while no AI may do that. */
    describe?: (signal: AbortSignal) => Promise<string>;
    /** Whose names a picture service should not learn by accident. */
    people: readonly Piece[];
    /** What the AI that describes it reads, if that is more than what everyone may read. */
    reads?: string;
    /** Asks what a picture of the user's own shows, for people who cannot see it. */
    asksWhatItShows?: boolean;
    /** What the painter is told, until the user changes it. */
    begins?: string;
    /** What the button says that it paints, such as "one picture". */
    paints?: string;
  }
</script>

<script lang="ts">
  import { onDestroy, type Snippet, untrack } from "svelte";
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import Easel from "../../ui/Easel.svelte";
  import Faces from "../../ui/Faces.svelte";
  import Icon from "../../ui/Icon.svelte";
  import Notice from "../../ui/Notice.svelte";
  import { NotAdjusted } from "../../ui/readers";
  import Select from "../../ui/Select.svelte";
  import TextArea from "../../ui/TextArea.svelte";
  import TextField from "../../ui/TextField.svelte";
  import { sessionEnded } from "../account";
  import { AiError, explain, makePicture, pictureWords, type Readers, sameService, staysHere } from "../ai";
  import { type Choice, labelOf, type Models } from "../ai/mine.svelte";
  import { toast } from "../../ui/toasts.svelte";
  import { ASKED } from "../together/words";
  import { address } from "../shell/address";
  import { fetchFace, painted } from "./faces";
  import { NotAPicture, redraw } from "./pictures.svelte";
  import { namingOf } from "./story/values";

  type Props = {
    subject: Subject;
    models: Models;
    /** The AI services that may read the story, or this page outside of one. */
    readers: Readers;
    /** Whether these are kept with a story, or only while a page is open. */
    inStory: boolean;
    /** Adds one, once the user has agreed. `readers` has it after that. */
    onallow: (service: ServiceRef) => unknown;
    /** Saves the picture that was picked, and the words that say what is on it.
     * Rejects if it could not. */
    onkeep: (picture: Uint8Array, words: string) => Promise<void>;
    onclose: () => void;
    /** Others are in the story too. Then `onallow` only asks them. */
    isShared?: boolean;
    /** Looks again who may read, right before something goes out. */
    onlook?: () => Promise<void>;
    /** In place of `makePicture`, such as one that looks again who may read. */
    make?: typeof makePicture;
    /** Which AI writes the description, and a way to change it. */
    writes?: Snippet;
  };

  let { subject, models, readers, inStory, onallow, onkeep, onclose, isShared = false, onlook, make = makePicture, writes }: Props = $props();

  const NO_PICTURE = "This file is not a picture that your browser can open.";
  let gone = false;
  let open = $state(true);
  let text = $state(untrack(() => subject.begins ?? ""));
  /** The user's own words, while there are others in their place. */
  let before = $state<string>();
  let picked = $state<string>();
  let problem = $state("");

  const key = (one: Choice) => JSON.stringify([one.ref.service, one.ref.model]);
  // One that was picked and is gone is not replaced by another.
  const usual = $derived(models.wantedFor("pictures") ? models.forJob("pictures") : models.painters[0]);
  const painter = $derived(models.painters.find((one) => key(one) === picked) ?? usual);
  const local = $derived(
    !!painter && "own" in painter.target && staysHere(painter.target.own),
  );
  const known = $derived(!!painter && readers.some((one) => sameService(one, painter.ref.service)));

  /** A name can be a flower too, so this stops nothing. */
  const naming = $derived(namingOf(text, subject.people));

  // Writing the description

  let writing = $state.raw<AbortController>();
  async function describe(ask: NonNullable<Subject["describe"]>) {
    const stop = new AbortController();
    writing = stop;
    problem = "";
    try {
      const described = await ask(stop.signal);
      if (text.trim()) before = text;
      text = described;
    } catch (error) {
      if (stop.signal.aborted) return;
      problem = error instanceof NotAdjusted ? error.message : "That did not work. Try again.";
    } finally {
      writing = undefined;
    }
  }

  // Making the picture

  interface Made {
    bytes: Uint8Array;
    /** What the AI was told. */
    words: string;
    own: boolean;
  }
  const files = new Map<string, Made>();
  /** What the user says is on each picture of their own. */
  const ownWords = $state<Record<string, string>>({});
  let made = $state.raw<string[]>([]);
  let shown = $state<string>();
  let painting = $state.raw<AbortController>();
  let saving = $state(false);
  /** The program of the user's writes down what it is asked for. */
  let keepsRecord = $state(false);

  function add(one: Made) {
    const src = URL.createObjectURL(new Blob([one.bytes as Uint8Array<ArrayBuffer>]));
    files.set(src, one);
    made = [...made, src];
    shown = src;
  }
  const isOwn = $derived(shown !== undefined && files.get(shown)!.own);

  onDestroy(() => {
    gone = true;
    writing?.abort();
    painting?.abort();
    for (const src of files.keys()) URL.revokeObjectURL(src);
  });

  async function paint(anyway = false) {
    const target = painter?.target;
    if (!painter || !target || painting) return;
    problem = "";
    keepsRecord = false;
    if (!text.trim()) {
      problem = "Write what the picture shows first.";
      return;
    }
    const stop = new AbortController();
    painting = stop;
    const words = text;
    const shape = subject.shape === "arch" ? "tall" : "wide";
    try {
      await onlook?.();
      if (stop.signal.aborted) return;
      // The button said so.
      if (!known) await onallow(painter.ref.service);
      if (stop.signal.aborted) return;
      if (!known && isShared) return void toast(ASKED);
      const blob = await make(target, { description: words, shape, intimate: false }, readers, {
        anyway,
        signal: stop.signal,
      });
      const bytes = await redraw(blob);
      if (stop.signal.aborted) return;
      add({ bytes, words, own: false });
    } catch (error) {
      if (stop.signal.aborted) return;
      if (error instanceof AiError) {
        if (error.problem === "signed_out") void sessionEnded();
        keepsRecord = error.problem === "keeps_record" && "own" in target;
        problem = keepsRecord ? "" : explain(error);
      } else {
        problem = explain("bad_picture");
      }
    } finally {
      if (painting === stop) painting = undefined;
    }
  }

  function stopPainting() {
    painting?.abort();
    painting = undefined;
  }

  async function save(picture: () => Promise<Uint8Array>, words = "") {
    saving = true;
    problem = "";
    try {
      await onkeep(await picture(), words);
      open = false;
    } catch (error) {
      problem =
        error instanceof NotAPicture
          ? NO_PICTURE
          : "The picture could not be saved. It needs a connection.";
    } finally {
      saving = false;
    }
  }

  function keep(src: string) {
    const { bytes, words, own } = files.get(src)!;
    return save(async () => bytes, (own ? (ownWords[src] ?? "") : words).trim());
  }

  /** Keeps it, or asks first what it shows. */
  async function bring(file: Blob) {
    if (!subject.asksWhatItShows) return save(() => redraw(file));
    problem = "";
    try {
      const bytes = await redraw(file);
      if (gone) return;
      add({ bytes, words: "", own: true });
    } catch {
      problem = NO_PICTURE;
    }
  }

  /** One of those that come with the app. */
  let face = $state<string>();
  async function take(src: string) {
    problem = "";
    try {
      const bytes = await fetchFace(src);
      if (!gone && face === src) add({ bytes, words: "", own: false });
    } catch {
      problem = "The picture could not be fetched. It needs a connection.";
    }
  }

  // Pressing beside the dialog must not throw away what was made.
  const precious = $derived(!!painting || made.length > 0);
</script>

<Dialog bind:open title={subject.title} wide dismissable={!precious} {onclose}>
  <div class={["cols", subject.shape]}>
    <Easel
      shape={subject.shape}
      {made}
      {shown}
      now={subject.now}
      working={painting || saving ? "waiting" : undefined}
      onshow={(src) => (shown = src)}
      onstop={stopPainting}
      onkeep={keep}
      onagain={() => paint()}
      onfile={bring}
    />
    <div class="words">
      {#if subject.shape === "arch"}
        <Faces label="Painted faces" items={painted} choosing bare bind:value={face} onchange={take} />
      {/if}
      {#if isOwn}
        <TextField
          label="What it shows"
          hint="Read aloud to someone who cannot see it. You can leave this empty. No AI gets it."
          autocomplete="off"
          maxlength={1000}
          bind:value={() => ownWords[shown!] ?? "", (words) => (ownWords[shown!] = words)}
        />
      {/if}
      {#if painter}
        <TextArea
          label="What {painter.service} is told"
          rows={6}
          maxlength={6000}
          hint="Write what can be seen. Change what you like before it goes anywhere."
          bind:value={text}
        />
        {#if naming}
          <Notice title={naming}>
            {painter.service} would see that when {painter.name} paints. Say how they look instead, or
            leave it if you do not mind.
          </Notice>
        {/if}
        {const describer = $derived(subject.describe)}
        {#if describer}
          <div class="write">
            {#if writing}
              <span role="status">Writing it…</span>
              <Button small onclick={() => writing?.abort()}>Stop</Button>
            {:else}
              <Button small icon="quill" onclick={() => describe(describer)}>Describe it for me</Button>
              {#if before !== undefined}
                <Button small onclick={() => ((text = before!), (before = undefined))}>Put my words back</Button>
              {/if}
            {/if}
            <p class="mut">An AI that writes does this{subject.reads ? `. It reads ${subject.reads}` : ", from what everyone may read"}. {@render writes?.()}</p>
          </div>
        {/if}
        <Select
          label="Painted by"
          options={models.painters.map((one) => ({ value: key(one), label: labelOf(one) }))}
          hint={local
            ? "It stays on your computer."
            : `${painter.service} gets this text, and may keep it for a while. OpenAI, for example, keeps it for up to 30 days.`}
          bind:value={() => key(painter), (value) => (picked = value)}
        />
        {#await pictureWords(false) then words}
          <p class="mut added"><Icon name="lock" size={16} /><span>Always added: “{words}”</span></p>
        {/await}
        {#if !known && isShared}
          <Notice title="The others have to agree first">
            {painter.service} may not read anything of this story yet. Everybody in it is asked, and once all have
            said yes, it can paint here.
          </Notice>
        {:else if !known}
          <Notice title="New for {inStory ? 'this story' : 'this page'}">
            {painter.service} may not read anything {inStory ? "of this story" : "here"} yet. It is told
            only what is written above. From then on it counts as one that may read
            {inStory ? "the story" : "what is on this page, until you leave it"}, so InnKeeper does not
            ask again if you pick an AI of theirs to write.
          </Notice>
        {/if}
        {#if keepsRecord}
          <Notice look="warning" title="It writes down what you ask for">
            <p>{explain("keeps_record")}</p>
            <Button small onclick={() => paint(true)}>Paint it anyway</Button>
          </Notice>
        {/if}
      {:else if models.painters.length > 0}
        <Select
          label="Painted by"
          hint="The one that usually paints is not there. Nothing goes to another by itself."
          options={[
            { value: "", label: "Pick another", disabled: true },
            ...models.painters.map((one) => ({ value: key(one), label: labelOf(one) })),
          ]}
          bind:value={() => "", (value) => (picked = value)}
        />
      {:else if models.ready}
        <p>
          An AI can paint one for you once you have a service that makes pictures.
          <a href={address.services}>Add one</a>
        </p>
      {/if}
      {#if problem}<Notice look="problem">{problem}</Notice>{/if}
    </div>
  </div>
  {#snippet actions()}
    <Button onclick={() => (open = false)}>Close</Button>
    {#if painter && (!shown || painting || isOwn)}
      <Button look={isOwn ? "plain" : "main"} icon="picture" busy={!!painting} onclick={() => paint()}>
        {#if known}
          Paint {subject.paints ?? "it"} with {painter.service}
        {:else if isShared}
          Ask the others
        {:else}
          Allow and paint{subject.paints ? ` ${subject.paints}` : ""} with {painter.service}
        {/if}
      </Button>
    {/if}
  {/snippet}
</Dialog>

<style>
  .cols {
    display: grid;
    grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr);
    gap: 26px;
    align-items: start;
  }
  .cols.arch {
    grid-template-columns: minmax(0, 300px) minmax(0, 1fr);
  }
  .words {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 18px;
  }
  .write {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 12px;
    margin-top: -8px;
  }
  .write p {
    flex-basis: 100%;
  }
  .mut {
    margin: 0;
    color: var(--mut);
    font-size: 14px;
  }
  .added {
    display: flex;
    gap: 8px;
  }
  .added :global(svg) {
    flex: none;
    margin-top: 2px;
  }
  @media (max-width: 640px) {
    .cols,
    .cols.arch {
      grid-template-columns: minmax(0, 1fr);
      gap: 20px;
    }
  }
</style>
