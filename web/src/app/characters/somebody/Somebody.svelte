<script lang="ts">
  import { onDestroy, tick, untrack } from "svelte";
  import { openPiece } from "../../../engine";
  import type { ServiceRef } from "../../../protocol/ServiceRef";
  import Button from "../../../ui/Button.svelte";
  import Faces from "../../../ui/Faces.svelte";
  import Icon from "../../../ui/Icon.svelte";
  import Notice from "../../../ui/Notice.svelte";
  import Portrait from "../../../ui/Portrait.svelte";
  import Select from "../../../ui/Select.svelte";
  import Steps from "../../../ui/Steps.svelte";
  import TextArea from "../../../ui/TextArea.svelte";
  import TextField from "../../../ui/TextField.svelte";
  import { explain, AiError } from "../../ai";
  import { type Choice, labelOf, Models } from "../../ai/mine.svelte";
  import { stayAwake } from "../../assistant/awake";
  import { givenAwayBy, tellsSecretly } from "../../assistant/tidy";
  import { address } from "../../shell/address";
  import type { Inside } from "../../shell/screens";
  import { askBeforeLeaving } from "../../shell/unsent.svelte";
  import { fetchFace, painted } from "../faces";
  import { hasMinors, UNDER_18 } from "../level";
  import Paint from "../Paint.svelte";
  import { readable } from "../records";
  import { newThing } from "../thing.svelte";
  import TraitPicker from "../TraitPicker.svelte";
  import { type Draft, emptyDraft, filledUp, pieceOf, startedWith } from "./piece";
  import { writer } from "./writer";

  let { data }: Inside = $props();

  const models = untrack(() => new Models(data));
  let gone = false;

  let step = $state<1 | 2 | 3>(1);
  let sentence = $state("");
  let draft = $state<Draft>(emptyDraft());
  /** The address of a painted face, or "own" for a picture of the user's. */
  let face = $state<string>();
  let own = $state.raw<{ bytes: Uint8Array; src: string }>();
  let painting = $state(false);
  let allowed = $state.raw<ServiceRef[]>([]);
  let top: HTMLElement;

  const src = $derived(face === "own" ? own?.src : face);

  // Who writes

  let picked = $state<string>();
  const key = (one: Choice) => JSON.stringify([one.ref.service, one.ref.model]);
  const choice = $derived(
    models.choices.find((one) => key(one) === picked) ??
      (models.default ? models.find(models.default) : undefined) ??
      models.choices[0],
  );
  const canWrite = $derived(choice !== undefined);
  let writing = $state.raw<AbortController>();
  $effect(() => (writing ? stayAwake() : undefined));
  let problem = $state("");
  /** The AI did not get to the end. */
  let unfinished = $state("");
  let saving = $state(false);

  onDestroy(() => {
    gone = true;
    writing?.abort();
    models.close();
    if (own) URL.revokeObjectURL(own.src);
  });

  const said = $derived(
    [sentence, draft.name, draft.line, draft.examples, draft.opening, ...draft.sections.map(({ text }) => text)].some(
      (text) => text.trim() !== "",
    ) || draft.traits.length > 0,
  );
  askBeforeLeaving(() => said && !saving);

  async function go(to: 1 | 2 | 3) {
    step = to;
    problem = "";
    await tick();
    top.focus({ preventScroll: true });
    top.scrollIntoView({ block: "start" });
  }

  /** What stands in their line only because it was the first sentence. */
  let brought = "";
  /** The first sentence goes along as their line, until the person writes another one. */
  function bring() {
    if (draft.line.trim() && draft.line !== brought) return;
    draft.line = brought = sentence.trim().replace(/\s+/g, " ");
  }

  /** What Keeper wrote, and from what, so that nothing is written over unasked. */
  let written = $state.raw<{ from: string; was: string }>();
  const wanted = $derived(choice ? `${key(choice)} ${sentence.trim()}` : "");
  const replaces = $derived(
    written !== undefined && sentence.trim() !== "" && written.from !== wanted && written.was !== JSON.stringify(draft),
  );

  const secret = $derived(givenAwayBy(draft.line, draft.name, draft.sections));

  async function goOn() {
    if (!canWrite || !choice || !sentence.trim()) {
      bring();
      return go(2);
    }
    if (written?.from === wanted) return go(2);
    const from = wanted;
    const stop = new AbortController();
    writing = stop;
    problem = unfinished = "";
    try {
      const { cut, ...answer } = await writer(sentence.trim(), choice, stop.signal);
      if (gone || writing !== stop) return;
      draft = filledUp(answer);
      // “Go on” has the rest written, with all of it anew.
      written = { from: cut ? "" : from, was: JSON.stringify(draft) };
      if (cut) unfinished = cut === "stopped" ? "You stopped Keeper." : explain(cut);
      await go(2);
    } catch (error) {
      if (stop.signal.aborted) return;
      problem = error instanceof AiError ? explain(error) : "That did not work. Try again, or write it yourself.";
    } finally {
      if (writing === stop) writing = undefined;
    }
  }

  /** Gives them the face that was picked. They stay as they are if it cannot be had. */
  async function dress(id: string) {
    if (!face) return;
    try {
      const bytes = face === "own" ? own!.bytes : await fetchFace(face);
      const picture = await data.savePicture(id, bytes as Uint8Array<ArrayBuffer>);
      const kept = await data.get(id);
      if (kept?.state !== "open") return;
      await data.save({ id, collection: "character", parent: null, content: { ...(kept.content as object), picture } });
    } catch {
      // It can be chosen on their page.
    }
  }

  async function save(piece = pieceOf(draft)) {
    if (saving) return;
    saving = true;
    problem = "";
    try {
      await data.save({ id: piece.id, collection: "character", parent: null, content: piece });
      await dress(piece.id);
      if (!gone) location.hash = address.change(piece.id);
    } catch {
      problem = "Your browser did not let InnKeeper keep it. Try again.";
      saving = false;
    }
  }

  /** To the page with everything on it, with what is known already. */
  function myself() {
    const { content } = newThing("character");
    // For Keeper it may say what nobody knows. Without it the page asks for no secret.
    void save(startedWith(openPiece(content), sentence.trim(), canWrite));
  }

  const readsIt = {
    everyone: "Everyone in the story knows this.",
    character: "Hidden until it comes out. Only they and the narrator know.",
    narrator: "Only the narrator knows this.",
    nobody: "Only for you. No AI reads it.",
  };
  const othersTraits = async () =>
    readable(await data.list("character"), openPiece).flatMap(({ sections }) =>
      sections.flatMap(({ traits }) => traits ?? []),
    );
</script>

<div class="page">
  <a class="back" href={address.collection}><Icon name="back" size={18} />Yours</a>
  <header>
    <h1 tabindex="-1" bind:this={top}>{(step > 1 && draft.name.trim()) || "Somebody new"}</h1>
    <Steps at={step} of={3} />
  </header>

  {#if step === 1}
    <TextArea
      label="Who is it?"
      rows={3}
      maxlength={2000}
      placeholder={canWrite
        ? "A night watchman who is afraid of the dark and has told nobody."
        : "A night watchman with a grey coat and two lanterns."}
      hint={canWrite
        ? "One sentence is enough. Keeper writes the rest, and you change what you like."
        : "One sentence is enough to begin with. Everyone in the story may be told it. Secrets have a place of their own on the next page."}
      bind:value={sentence}
    />
    {#if canWrite && choice}
      <Select
        label="Written by"
        options={models.choices.map((one) => ({ value: key(one), label: labelOf(one) }))}
        hint="{choice.service} gets this sentence, and nothing else of yours."
        bind:value={() => key(choice), (value) => (picked = value)}
      />
    {/if}
    <section aria-labelledby="somebody-face">
      <h2 id="somebody-face">A face</h2>
      <Faces
        label="A face"
        items={own ? [{ id: "own", name: "Your picture", src: own.src }, ...painted] : painted}
        choosing
        bare
        bind:value={face}
      />
      <div class="row">
        <Button onclick={() => (painting = true)}>Upload or make one</Button>
        {#if face}<Button onclick={() => (face = undefined)}>No face</Button>{/if}
      </div>
    </section>
  {:else}
    <div class="known">
      <Portrait name={draft.name || "?"} {src} size="large" />
      <p>{sentence.trim() || "Nothing is saved before the last step."}</p>
    </div>
  {/if}

  {#if step === 2}
    {#if unfinished}
      <Notice>
        {unfinished} What was finished is here, and the rest is missing. Write it yourself, or press “Back” and
        then “Go on” to have Keeper write all of it again.
      </Notice>
    {/if}
    <TextField label="Name" autocomplete="off" maxlength={200} bind:value={draft.name} />
    <TextField
      label="In one line"
      hint="Everyone in the story may be told this."
      autocomplete="off"
      maxlength={300}
      bind:value={draft.line}
    />
    {#if secret}
      <Notice look="warning">The line may give away what stands in “{secret}”. Every AI in the story reads the line.</Notice>
    {:else if tellsSecretly(draft.line)}
      <Notice look="warning">The line may tell a secret, and every AI in the story reads that.</Notice>
    {/if}
    <div class="age">
      <TextField
        label="Age"
        hint="In years. Sharing or publishing something sexual needs it."
        inputmode="numeric"
        autocomplete="off"
        maxlength={6}
        bind:value={
          () => String(draft.age ?? ""),
          (typed) => {
            const digits = typed.replace(/\D/g, "");
            draft.age = digits ? Number(digits) : null;
          }
        }
      />
      <p class="young" role="status">{hasMinors([draft]) ? UNDER_18 : ""}</p>
    </div>
    {#each draft.sections as section, at (at)}
      <TextArea label={section.title || "Untitled"} hint={readsIt[section.reader]} rows={4} bind:value={section.text} />
    {/each}
  {:else if step === 3}
    <section aria-labelledby="somebody-like">
      <h2 id="somebody-like">Personality</h2>
      <TraitPicker
        of="Personality"
        traits={draft.traits}
        age={draft.age}
        others={othersTraits}
        onchange={(traits) => (draft.traits = traits)}
      />
    </section>
    <TextArea
      label="How they talk"
      hint="A few lines they would say. Their AI and the narrator read them."
      rows={4}
      bind:value={draft.examples}
    />
    <TextArea
      label="What they say first"
      hint="A story with them can begin with this. You can leave it empty."
      rows={3}
      bind:value={draft.opening}
    />
    <p class="mut">
      Which AI plays them is chosen in each story. Everything here can be changed later, on their page.
    </p>
  {/if}

  {#if step === 1 && replaces && !writing}
    <Notice>“Go on” has Keeper write them anew, and what you changed on the next pages goes.</Notice>
  {/if}
  {#if problem}<Notice look="problem">{problem}</Notice>{/if}
  <div class="row">
    {#if step === 1}
      {#if writing}
        <Button look="main" busy>Keeper is writing</Button>
        <Button onclick={() => writing?.abort()}>Stop</Button>
      {:else}
        <Button look="main" onclick={goOn}>Go on</Button>
        <Button busy={saving} onclick={myself}>Write it all myself</Button>
      {/if}
    {:else if step === 2}
      <Button look="main" onclick={() => go(3)}>Go on</Button>
      <Button onclick={() => go(1)}>Back</Button>
    {:else}
      <Button look="main" busy={saving} onclick={() => save()}>Save</Button>
      <Button onclick={() => go(2)}>Back</Button>
    {/if}
  </div>
</div>
{#if painting}
  <Paint
    subject={{ title: "A face for somebody new", shape: "arch", now: src, people: [], begins: sentence.trim() }}
    {models}
    readers={allowed}
    inStory={false}
    onallow={(service) => (allowed = [...allowed, service])}
    onkeep={async (bytes) => {
      if (own) URL.revokeObjectURL(own.src);
      own = { bytes, src: URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>])) };
      face = "own";
    }}
    onclose={() => (painting = false)}
  />
{/if}

<style>
  .young {
    margin-top: 6px;
    font-size: 14px;
  }
  .page {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 22px;
    max-width: 720px;
  }
  .back {
    display: inline-flex;
    align-items: center;
    justify-self: start;
    gap: 6px;
    min-height: 44px;
    margin-bottom: -14px;
    color: var(--ink);
    font-weight: 600;
    text-decoration: none;
  }
  header,
  section {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 12px;
  }
  .age {
    max-width: 300px;
  }
  section > :global(.traits) {
    padding-left: 0;
  }
  h1 {
    outline: 0;
    overflow-wrap: anywhere;
  }
  .row,
  .known {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
  }
  .known {
    flex-wrap: nowrap;
    gap: 16px;
  }
  .known p,
  .mut {
    min-width: 0;
    color: var(--mut);
    overflow-wrap: anywhere;
  }
</style>
