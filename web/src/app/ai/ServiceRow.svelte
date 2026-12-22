<script lang="ts">
  import { onDestroy } from "svelte";
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import IconButton from "../../ui/IconButton.svelte";
  import { readerOf, stream } from "./index";
  import { type MyService, ownTarget } from "./mine.svelte";
  import ModelFinder from "./ModelFinder.svelte";
  import { listOwnModels, type ModelInfo } from "./own";
  import { AiError } from "./problem";
  import ProblemNote from "./ProblemNote.svelte";
  import ServiceForm from "./ServiceForm.svelte";
  import { isLocal } from "./service";

  type Props = {
    service: MyService;
    /** Its models as just seen while connecting. Opens the list to pick from. */
    seen?: ModelInfo[];
    onchange: (service: MyService) => void;
    onremove: () => void;
  };

  let { service, seen, onchange, onremove }: Props = $props();

  // Only the first value matters: it opens the list right after adding.
  // svelte-ignore state_referenced_locally
  let found = $state.raw(seen);
  let changing = $state(false);
  let removing = $state(false);
  let looking = $state(false);
  let failure = $state.raw<AiError>();
  /** The model being tested, and what it said once it is done. */
  let test = $state.raw<{ model: string; answer?: string }>();

  const local = $derived(isLocal(service.base_url));
  const stop = new AbortController();
  onDestroy(() => stop.abort());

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

  /** One short message with nothing of the user's in it. */
  async function say(model: string) {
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
      for await (const event of stream(target, chat, [readerOf(target)], stop.signal)) {
        if (event.type === "delta") answer += event.text;
      }
      test = { model, answer: answer.trim() };
    } catch (thrown) {
      test = undefined;
      failed(thrown);
    }
  }

  function changed(next: MyService, models: ModelInfo[]) {
    changing = false;
    failure = undefined;
    if (found) found = models;
    onchange(next);
  }
</script>

<article aria-label={service.name}>
  <header>
    <div>
      <h3>{service.name}</h3>
      <p class="quiet">{URL.parse(service.base_url)?.host}</p>
    </div>
    <div class="buttons">
      <Button small icon="edit" onclick={() => (changing = !changing)}>Change</Button>
      <Button small icon="remove" onclick={() => (removing = true)}>Remove</Button>
    </div>
  </header>

  {#if local}
    <p class="quiet">
      This AI runs on a computer of yours, and only a browser on that computer can reach it. Your
      phone cannot, unless whoever runs this server offers it to everyone.
    </p>
  {/if}

  {#if changing}
    <ServiceForm {service} onsave={changed} oncancel={() => (changing = false)} />
  {:else}
    {#if service.models.length > 0}
      <ul aria-label="Models you use">
        {#each service.models as model (model.id)}
          <li>
            <span class="model">{model.name}</span>
            <Button
              small
              busy={test?.model === model.id && test.answer === undefined}
              aria-label="Test {model.name}"
              onclick={() => say(model.id)}
            >
              Test
            </Button>
            <IconButton
              icon="close"
              label="Stop using {model.name}"
              onclick={() =>
                onchange({ ...service, models: service.models.filter(({ id }) => id !== model.id) })}
            />
          </li>
        {/each}
      </ul>
    {:else}
      <p>Pick at least one model to use this service.</p>
    {/if}
    <div role="status">
      {#if test?.answer}
        <p class="answer">It works. The answer: “{test.answer}”</p>
      {:else if test?.answer === ""}
        <p class="answer">It answered, but with no words. Try another model.</p>
      {:else if test}
        <p class="quiet">Asking it to say hello…</p>
      {/if}
    </div>
    {#if failure}<ProblemNote problem={failure} {local} />{/if}
    {#if found}
      <ModelFinder {found} picked={service.models} onchange={(models) => onchange({ ...service, models })} />
      <div><Button onclick={() => (found = undefined)}>Done</Button></div>
    {:else}
      <div><Button icon="add" busy={looking} onclick={look}>Pick models</Button></div>
    {/if}
  {/if}
</article>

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
  article {
    display: grid;
    gap: 14px;
    padding: 18px 20px 20px;
    border-radius: var(--r);
    background: var(--panel);
  }
  header {
    display: flex;
    flex-wrap: wrap;
    align-items: start;
    justify-content: space-between;
    gap: 10px;
  }
  h3 {
    font-size: 22px;
    overflow-wrap: anywhere;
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
  li {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 0;
    border-top: 1px solid var(--line);
  }
  li:last-child {
    border-bottom: 1px solid var(--line);
  }
  .model {
    flex: 1;
    min-width: 0;
    font-weight: 600;
    overflow-wrap: anywhere;
  }
</style>
