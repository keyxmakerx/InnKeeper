<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import type { Models } from "../ai/mine.svelte";
  import { sameService } from "../ai/stream";
  import { isHome, offerOf, type Taste } from "./taste.svelte";

  type Props = { taste: Taste; models: Models };
  let { taste, models }: Props = $props();

  const uid = $props.id();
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
  <section class="comes" aria-labelledby="{uid}-title">
    <h2 id="{uid}-title">Is this you?</h2>
    <p class="small">Noticed while you played. It does nothing until you say yes.</p>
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
  </section>
{/if}

<style>
  section { display: grid; gap: 6px; }
  h2 { font: 700 21px/1.2 var(--head); }
  .noticed b { display: block; font-size: 18px; }
  .small { color: var(--mut); font-size: 15px; line-height: 1.45; }
  .do { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 6px; }
</style>
