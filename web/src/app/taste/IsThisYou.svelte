<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import Panel from "../../ui/Panel.svelte";
  import type { Models } from "../ai/mine.svelte";
  import { sameService } from "../ai/stream";
  import { isHome, offerOf, type Taste } from "./taste.svelte";

  type Props = { taste: Taste; models: Models };
  let { taste, models }: Props = $props();

  const waiting = $derived(taste.waiting && offerOf(taste.waiting.code));
  /** The services that would get it, by name. */
  const getters = $derived([
    ...new Set(
      models.choices
        .filter(({ ref }) => taste.mayGet(ref.service))
        .filter((one) => !taste.waiting?.home || isHome(one))
        .filter((one, at, all) => all.findIndex(({ ref }) => sameService(ref.service, one.ref.service)) === at)
        .map(({ service }) => service),
    ),
  ]);
</script>

{#if taste.waiting && waiting}
  <Panel icon="star" title="Is this you?" line="Noticed while you played. It does nothing until you say yes.">
    <p class="noticed">
      {waiting.kind === "enjoyed" ? "You seem to enjoy:" : "You seem to be tired of:"}
      <b>{waiting.words}</b>
    </p>
    <p class="small">
      {#if getters.length}
        With a yes, {getters.join(" and ")} can get this line.
      {:else}
        No AI gets this yet. You choose which ones may under “Your taste”.
      {/if}
      {#if taste.waiting.home}Only AIs on your own computer can, because one of those noticed it.{/if}
    </p>
    <div class="do">
      <Button look="main" onclick={() => taste.answer(true)}>That’s me</Button>
      <Button onclick={() => taste.answer(false)}>Not me</Button>
    </div>
  </Panel>
{/if}

<style>
  .noticed b { display: block; font: 700 21px/1.3 var(--head); }
  .small { color: var(--mut); font-size: 15px; line-height: 1.45; }
  .do { display: flex; flex-wrap: wrap; gap: 8px; }
</style>
