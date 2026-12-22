<script lang="ts">
  import { untrack } from "svelte";
  import type { Audience } from "../../protocol/Audience";
  import type { Speaker } from "../../ui/cast";
  import Notice from "../../ui/Notice.svelte";
  import Row from "../../ui/Row.svelte";
  import Select from "../../ui/Select.svelte";
  import Switch from "../../ui/Switch.svelte";
  import WillBeSent from "../../ui/WillBeSent.svelte";
  import type { Playing } from "./playing.svelte";
  import { explainRequest, wholeText } from "./sent";

  type Props = {
    playing: Playing;
    /** Who could write the next reply, the likeliest first. */
    voices: readonly Speaker[];
  };
  let { playing, voices }: Props = $props();

  let who = $state(untrack(() => voices[0]?.id));
  const voice = $derived<Audience>(
    who === "narrator" || who === "outside" ? who : { character: who! },
  );
  let spoilers = $state(false);
  const name = $derived(voices.find(({ id }) => id === who)?.name ?? "");
  const found = $derived.by(() => {
    if (!playing.story.saved) return undefined;
    try {
      return playing.preview(voice);
    } catch {
      // Its text could quote the story, so it goes no further.
      return undefined;
    }
  });
  const told = $derived(typeof found === "object" ? explainRequest(found, voice, spoilers) : undefined);
</script>

<p class="lead">
  This is what the AI would get if this one wrote next. Nothing is sent by looking. It can tell you
  more than you want to know while you play.
</p>
<Select
  label="The next reply is by"
  options={voices.map(({ id, name }) => ({ value: id, label: name }))}
  bind:value={who}
/>
{#if told?.spoils}
  <Switch
    label="Show spoilers"
    hint="Some of this was marked as a spoiler, to be found out by playing."
    bind:checked={spoilers}
  />
{/if}
{#if typeof found === "object" && told}
  <div class="sent">
    <WillBeSent
      who={name}
      model={found.model.name}
      reader="run by {found.model.service}"
      parts={told.parts}
      left={told.left}
      room={found.room}
    />
  </div>
  {#if found.prompt.search_cut_short}
    <Notice look="warning">
      Some lorebook entries were not looked for, because their patterns take too long to search.
    </Notice>
  {/if}
  {#if spoilers || !told.spoils}
    <Row title="The whole request, word for word">
      <p class="whole">{wholeText(found)}</p>
    </Row>
  {/if}
{:else if found === "no_model"}
  <Notice title="No model yet">Choose a model for {name} first.</Notice>
{:else}
  <Notice look="problem">This cannot be shown right now.</Notice>
{/if}

<style>
  .lead {
    margin-bottom: 14px;
    color: var(--mut);
  }
  .sent {
    margin: 18px 0;
  }
  .whole {
    max-height: 50dvh;
    overflow-y: auto;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  }
</style>
