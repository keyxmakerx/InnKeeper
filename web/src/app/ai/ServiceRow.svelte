<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import type { ModelPurpose } from "../../protocol/ModelPurpose";
  import type { ServiceUsage } from "../../protocol/ServiceUsage";
  import type { Tuning } from "../../protocol/Tuning";
  import Button from "../../ui/Button.svelte";
  import Choice from "../../ui/Choice.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import IconButton from "../../ui/IconButton.svelte";
  import type { UsageCount } from "../../ui/usage";
  import Usage from "../../ui/Usage.svelte";
  import HowItWrites from "./HowItWrites.svelte";
  import { askUsage, decide, keepsRecord, readerOf, speak, stream, voicesOf } from "./index";
  import type { Kept } from "./kept.svelte";
  import { clockAt, meterOf, PARTS, partsOf, unitOf } from "./meter";
  import { type MyService, ownTarget } from "./mine.svelte";
  import PictureSetup from "./PictureSetup.svelte";
  import ModelFinder from "./ModelFinder.svelte";
  import { listOwnModels, type ModelInfo, readWorkflow } from "./own";
  import { AiError, explain } from "./problem";
  import ProblemNote from "./ProblemNote.svelte";
  import ServiceForm from "./ServiceForm.svelte";
  import { decidesPictures, GOOGLE_READS, MAPLE_SAYS, purposesAt, saysUsage, staysHere } from "./service";

  type Props = {
    service: MyService;
    /** Its models as just seen while connecting. Opens the list to pick from. */
    seen?: ModelInfo[];
    /** What was counted here in the last days. */
    counts: UsageCount[];
    /** The same for what it read aloud. */
    aloud: UsageCount[];
    /** What the user has set for one of its models. */
    tuning: (model: string) => Tuning | null;
    ontune: (model: string, tuning: Tuning) => void;
    /** Settings that the user has kept under a name. */
    kept: Kept;
    onchange: (service: MyService) => void;
    onremove: () => void;
  };

  let { service, seen, counts, aloud, tuning, ontune, kept, onchange, onremove }: Props = $props();

  // Only the first value matters: it opens the list right after adding.
  // svelte-ignore state_referenced_locally
  let found = $state.raw(seen);
  // svelte-ignore state_referenced_locally
  let open = $state(!!seen || service.models.length === 0);
  let changing = $state(false);
  let removing = $state(false);
  let looking = $state(false);
  let failure = $state.raw<AiError>();
  /** The model being tested, and what to say about it once it is done. */
  let test = $state.raw<{ model: string; outcome?: string }>();

  const local = $derived(staysHere(service));
  const stop = new AbortController();
  onDestroy(() => stop.abort());

  /** What the service itself last said about the account. */
  let said = $state.raw<{ usage: ServiceUsage; at: string }>();
  let asking = $state(false);
  let silent = $state(false);
  const meter = $derived(said && meterOf(said.usage));
  const painter = $derived(
    service.models.length > 0 && service.models.every(({ purpose }) => purpose === "pictures"),
  );
  const note = $derived([meter?.note, "Only you see this."].filter(Boolean).join(" "));

  async function check(at: MyService) {
    if (!saysUsage(at.kind, at.base_url)) return;
    asking = true;
    try {
      const usage = await askUsage(ownTarget(at, ""), stop.signal);
      said = usage ? { usage, at: `at ${clockAt(new Date())}` } : undefined;
      silent = false;
    } catch {
      silent = true;
    } finally {
      asking = false;
    }
  }
  onMount(() => void check(service));

  function failed(thrown: unknown) {
    if (stop.signal.aborted) return;
    failure = thrown instanceof AiError ? thrown : new AiError("service_failed");
  }

  async function look() {
    looking = true;
    failure = undefined;
    try {
      found = await listOwnModels(ownTarget(service, ""), stop.signal);
    } catch (thrown) {
      // A name can still be typed in.
      found = [];
      failed(thrown);
    }
    looking = false;
  }

  const DOES: Record<ModelPurpose, string> = {
    chat: "Writes",
    pictures: "Makes pictures",
    decisions: "Only directs scenes",
    speech: "Reads aloud",
  };
  const uses = $derived(purposesAt(service.kind, service.base_url));
  const purposes = $derived(uses.map((value) => ({ value, label: DOES[value] })));
  /** The model that is being set up. */
  let setting = $state<string>();

  function change(model: string, part: Partial<ModelInfo>) {
    const models = service.models.map((one) => (one.id === model ? { ...one, ...part } : one));
    onchange({ ...service, models });
  }

  /** One short message with nothing of the user's in it. */
  async function say({ id: model, purpose }: ModelInfo) {
    test = { model };
    failure = undefined;
    const target = { own: ownTarget(service, model) };
    const chat = {
      messages: [{ role: "user" as const, content: "Say hello in one short sentence." }],
      // Enough for a model that thinks first.
      params: { max_tokens: 1000 },
    };
    let answer = "";
    try {
      if (purpose === "pictures") {
        // A picture would cost minutes or money.
        await listOwnModels(target.own, stop.signal);
        if (service.kind === "comfyui" && !target.own.picture_setup?.workflow) {
          test = { model, outcome: "It answers. Now paste a workflow under “Set up”." };
          return;
        }
        const outcome = (await keepsRecord(target.own, stop.signal))
          ? `It answers. ${explain("keeps_record")}`
          : "It answers, and can be asked for a picture.";
        test = { model, outcome };
        return;
      }
      if (purpose === "speech") {
        const [voice] = (await voicesOf(target, stop.signal)).voices;
        if (!voice) {
          test = { model, outcome: "It does not say which voices it has. You enter their names in a story." };
          return;
        }
        const hello = { text: "Hello.", voice: voice.id, speed: 1 };
        await speak(target, hello, [readerOf(target)], stop.signal);
        test = { model, outcome: "It works. Pick its voices in a story, where you read a message aloud." };
        return;
      }
      if (purpose === "decisions") {
        const question = [{ ask: "Is it raining?" }];
        const [likely] = await decide(target, "Rain falls.", question, [readerOf(target)], stop.signal);
        test = { model, outcome: likely ? "It works." : "It gave no answer. Try another model." };
        return;
      }
      for await (const event of stream(target, chat, [readerOf(target)], stop.signal)) {
        if (event.type === "delta") answer += event.text;
      }
      const words = answer.trim();
      const outcome = words
        ? `It works. The answer: “${words}”`
        : "It answered, but with no words. Try another model.";
      test = { model, outcome };
    } catch (thrown) {
      test = undefined;
      failed(thrown);
    }
  }

  function changed(next: MyService, models: ModelInfo[]) {
    changing = false;
    failure = undefined;
    if (found) found = models;
    // Perhaps another account now.
    said = undefined;
    void check(next);
    onchange(next);
  }
</script>

<article aria-label={service.name}>
  <Usage
    name={service.name}
    shares={meter?.shares}
    balance={meter?.balance}
    {counts}
    unit={unitOf(counts, painter)}
    {note}
    asked={said?.at}
    onask={saysUsage(service.kind, service.base_url) ? () => check(service) : undefined}
    {asking}
    failed={silent}
    bind:open
  />
  {#if aloud.some(({ count }) => count > 0)}
    <Usage name="{service.name}, read aloud" counts={aloud} unit={partsOf(aloud)} note="{PARTS} Only you see this." />
  {/if}
  {#if open}
    <div class="more">{@render more()}</div>
  {/if}
</article>

{#snippet more()}
  <div class="top">
    <p class="quiet">{URL.parse(service.base_url)?.host}</p>
    <div class="buttons">
      <Button small icon="edit" onclick={() => (changing = !changing)}>Change</Button>
      <Button small icon="remove" onclick={() => (removing = true)}>Remove</Button>
    </div>
  </div>
  {#if local}
    <p class="quiet">
      This AI runs on a computer of yours, and only a browser on that computer can reach it. Your
      phone cannot, unless whoever runs this server offers it to everyone.
    </p>
  {/if}

  {#if changing}
    <ServiceForm {service} onsave={changed} oncancel={() => (changing = false)} />
  {:else}
    {#if service.kind === "gemini"}<p class="quiet">{GOOGLE_READS}</p>{/if}
    {#if service.through}<p class="quiet">{MAPLE_SAYS}</p>{/if}
    {#if service.models.length > 0}
      <ul aria-label="Models you use">
        {#each service.models as model (model.id)}
          <li>
            <span class="model">{model.name}</span>
            {#if purposes.length > 1}
              <Choice
                quiet
                aria-label="What {model.name} does"
                options={purposes}
                value={model.purpose ?? "chat"}
                onchange={(event) =>
                  change(model.id, { purpose: event.currentTarget.value as ModelPurpose })}
              />
            {/if}
            {#if model.purpose === "pictures" && !decidesPictures(service.kind, service.base_url)}
              <Button
                small
                aria-label="Set up {model.name}"
                aria-expanded={setting === model.id}
                onclick={() => (setting = setting === model.id ? undefined : model.id)}
              >
                Set up
              </Button>
            {/if}
            {#if (model.purpose ?? "chat") === "chat"}
              <Button
                small
                aria-label="How it writes: {model.name}"
                aria-expanded={setting === model.id}
                onclick={() => (setting = setting === model.id ? undefined : model.id)}
              >
                How it writes
              </Button>
            {/if}
            <Button
              small
              busy={test?.model === model.id && !test.outcome}
              aria-label="Test {model.name}"
              onclick={() => say(model)}
            >
              Test
            </Button>
            <IconButton
              icon="close"
              label="Stop using {model.name}"
              onclick={() =>
                onchange({ ...service, models: service.models.filter(({ id }) => id !== model.id) })}
            />
            {#if model.purpose === "pictures" && service.kind === "gemini"}
              <p class="quiet">
                Google puts an invisible mark in every picture that says an AI made it.
              </p>
            {/if}
            {#if setting === model.id && model.purpose === "pictures"}
              <div class="setup">
                <PictureSetup
                  kind={service.kind}
                  setup={model.picture_setup}
                  read={readWorkflow}
                  shared={false}
                  onchange={(picture_setup) => change(model.id, { picture_setup })}
                />
              </div>
            {:else if setting === model.id && (model.purpose ?? "chat") === "chat"}
              <div class="setup">
                <HowItWrites
                  target={{ own: ownTarget(service, model.id) }}
                  context={model.context_tokens}
                  tuning={tuning(model.id)}
                  onchange={(next) => ontune(model.id, next)}
                  {kept}
                />
              </div>
            {/if}
          </li>
        {/each}
      </ul>
    {:else}
      <p>Pick at least one model to use this service.</p>
    {/if}
    <div role="status">
      {#if test?.outcome}
        <p class="answer">{test.outcome}</p>
      {:else if test}
        <p class="quiet">Asking it something short…</p>
      {/if}
    </div>
    {#if failure}<ProblemNote problem={failure} {local} through={service.through} />{/if}
    {#if found}
      {#if local && uses.includes("chat")}
        <p class="quiet">
          Some models think before they answer. Without a graphics card that can take minutes. Switch
          thinking off in the program that runs the model.
        </p>
      {/if}
      <ModelFinder
        {found}
        picked={service.models}
        onchange={(models) => {
          const usual = uses[0]!;
          onchange({ ...service, models: models.map((one) => ({ purpose: usual, ...one })) });
        }}
      />
      <div><Button onclick={() => (found = undefined)}>Done</Button></div>
    {:else}
      <div><Button icon="add" busy={looking} onclick={look}>Pick models</Button></div>
    {/if}
  {/if}
{/snippet}

<Dialog title="Remove {service.name}?" bind:open={removing}>
  <p>
    Its key is deleted here too. Stories that use one of its models ask you to pick another. The
    key keeps working until you delete it in your account there.
  </p>
  {#snippet actions()}
    <Button onclick={() => (removing = false)}>Keep it</Button>
    <Button
      look="danger"
      onclick={() => {
        removing = false;
        onremove();
      }}
    >
      Remove
    </Button>
  {/snippet}
</Dialog>

<style>
  .more {
    display: grid;
    gap: 14px;
    padding: 10px 12px 18px;
  }
  .top {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }
  .buttons {
    display: flex;
    gap: 8px;
  }
  .quiet {
    color: var(--mut);
    overflow-wrap: anywhere;
  }
  .answer {
    color: var(--ok);
    overflow-wrap: anywhere;
  }
  .setup {
    flex-basis: 100%;
    padding: 8px 0 12px;
  }
  li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    padding: 6px 0;
    border-top: 1px solid var(--line);
    border-image: var(--rule) 1;
  }
  li:last-child {
    border-bottom: 1px solid var(--line);
  }
  .model {
    flex: 1 1 140px;
    min-width: min(140px, 100%);
    font-weight: 600;
    overflow-wrap: anywhere;
  }
</style>
