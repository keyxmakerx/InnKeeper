<script lang="ts">
  import type { ModelRef } from "../../protocol/ModelRef";
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Select from "../../ui/Select.svelte";
  import Switch from "../../ui/Switch.svelte";
  import { explain, AiError, isLocal } from "../ai";
  import { permits } from "../ai/mine.svelte";
  import type { Aloud } from "./aloud.svelte";
  import { TRY } from "./try";
  import { address } from "../shell/address";
  import { NARRATOR } from "./script";
  import { sourceKey } from "./voices.svelte";
  import VoiceRow from "./VoiceRow.svelte";

  type Props = {
    aloud: Aloud;
    /** Lets the service read this story from now on. */
    onallow?: (service: ModelRef) => Promise<boolean>;
    /** Whether others are in the story, and whose it is. What they write goes to a
     * service only once all have agreed, and in somebody else's story to none. */
    shared?: "host" | "guest";
  };
  let { aloud, onallow, shared }: Props = $props();

  /** More than fit on a screen. The rest are a tap away. */
  const FEW = 8;
  let all = $state(false);
  let busy = $state(false);
  /** Everybody in the story has been asked whether this one may read it. */
  let asked = $state.raw<ModelRef>();

  const { voices } = $derived(aloud);
  const { choice, source } = $derived(aloud);
  const everybody = $derived([{ id: NARRATOR, name: "The narrator" }, ...aloud.tale.people]);
  const shown = $derived(all ? everybody : everybody.slice(0, FEW));
  /** One of the user's own programs or of whoever runs this server costs nothing. */
  const free = $derived(
    !choice ||
      ("own" in choice.target ? isLocal(choice.target.own.base_url) : choice.target.global.local),
  );
  const options = $derived([
    ...(source ? [] : [{ value: "", label: "Pick one", disabled: true }]),
    ...aloud.speakers.map((one) => ({
      value: sourceKey(one.ref),
      label: `${one.name}, run by ${one.service}${permits(one)}`,
    })),
    ...(aloud.hasDevice ? [{ value: "device", label: "This device itself" }] : []),
  ]);
  function use(key: string) {
    aloud.stop();
    const picked = aloud.speakers.find(({ ref }) => sourceKey(ref) === key)?.ref;
    voices.use(picked ?? "device");
  }

  /** What failed while asking for the voices. */
  let missing = $state<string>();
  $effect(() => {
    if (!aloud.open || !voices.ready || !source) return;
    void sourceKey(source);
    missing = undefined;
    aloud.handOut().catch((thrown: unknown) => {
      missing = explain(thrown instanceof AiError ? thrown.problem : "service_failed");
    });
  });

  async function allow() {
    if (!choice) return;
    busy = true;
    if (await onallow?.(choice.ref)) {
      if (aloud.allowed) aloud.goOn();
      else asked = choice.ref;
    }
    busy = false;
  }
</script>

<Dialog title="Voices" side bind:open={aloud.open} onclose={() => aloud.closed()}>
  {#if aloud.open}
    <div class="page">
      {#if voices.unsaved}
        <Notice look="problem">The last change could not be saved. It is gone when you leave.</Notice>
      {/if}
      {#if options.length > (source ? 0 : 1)}
        <Select
          label="Who reads aloud"
          {options}
          value={source ? sourceKey(source) : ""}
          onchange={(event) => use(event.currentTarget.value)}
        />
        {#if source === "device"}
          <p class="mut">What is read goes to this device’s own speech program. On some phones that program can use
            the internet.</p>
        {:else if choice}
          <p class="mut">
            {choice.service} gets the text of each message that you have read aloud. The sound is
            kept nowhere.
            {#if !free}
              If the service charges you, it goes by how long the text is. Only the next sentence or
              two are made ahead.
            {/if}
          </p>
        {/if}
      {:else}
        <Notice title="Nothing here can read aloud yet">
          <p>This device has no voice of its own that works without sending the text away.</p>
          {#if shared === "guest"}
            <p>In a story of somebody else, no service can read aloud.</p>
          {:else}
            <p>A service that reads aloud can do it, such as a program on your own computer.</p>
            <Button href={address.services}>Add your own</Button>
          {/if}
        </Notice>
      {/if}

      {#if choice && !aloud.allowed && asked && sourceKey(asked) === sourceKey(choice.ref)}
        <Notice title="The others are asked">
          {choice.name} reads aloud here once everybody in the story has agreed.
        </Notice>
      {:else if choice && !aloud.allowed}
        <Notice title="New for this story">
          <p>
            {choice.name}, run by {choice.service}, would get the text of the messages that it reads
            aloud.
          </p>
          <p>
            Allowing it puts {choice.service} on the list of services that may read this story. If you
            ever choose an AI of {choice.service} to write here, InnKeeper does not ask you again.
          </p>
          <Button look="main" {busy} onclick={allow}>Allow for this story</Button>
        </Notice>
      {:else if source && aloud.waiting}
        <div><Button look="main" icon="sound" onclick={() => aloud.goOn()}>Read the message</Button></div>
      {/if}
      {#if missing}<Notice look="problem">The voices could not be listed. {missing}</Notice>{/if}
      {#if aloud.problem}<Notice look="problem">{aloud.problem}</Notice>{/if}

      {#if source && aloud.offered}
        <section aria-labelledby="who-speaks">
          <h3 id="who-speaks">Who speaks with which voice</h3>
          <ul>
            {#each shown as { id, name } (`${sourceKey(source)} ${id}`)}
              {const sound = $derived(aloud.soundOf(id))}
              {const trying = $derived(sound !== undefined && aloud.now === `${TRY} ${id}`)}
              <VoiceRow
                {name}
                {sound}
                voices={aloud.offered.voices}
                mixes={aloud.offered.mixes}
                {trying}
                ontry={() => (trying ? aloud.stop() : sound && aloud.try(id, sound))}
                onchange={(next) => aloud.give(id, next)}
              />
            {/each}
          </ul>
          {#if everybody.length > shown.length}
            <div><Button onclick={() => (all = true)}>Show all {everybody.length}</Button></div>
          {/if}
          <p class="mut">
            A voice reads well only in its own language. To hear one, a made-up sentence is read and
            nothing of your story.
          </p>
        </section>
      {/if}

      {#if source}
        <section>
          <Switch
            label="Read new replies aloud"
            hint="In this story, as soon as a reply is there."
            bind:checked={() => voices.readsNew(aloud.tale.id), (on) => voices.readNew(aloud.tale.id, on)}
          />
          <Switch
            label="The character reads all of it"
            hint="Otherwise the narrator reads what is not said by anyone."
            bind:checked={() => voices.whole, (on) => voices.setWhole(on)}
          />
        </section>
      {/if}
    </div>
  {/if}
</Dialog>

<style>
  .page {
    display: grid;
    gap: 18px;
  }
  .mut {
    color: var(--mut);
    font-size: 15px;
  }
  h3 {
    font: 600 16px/1.4 var(--ui);
  }
  section {
    display: grid;
    gap: 10px;
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
</style>
