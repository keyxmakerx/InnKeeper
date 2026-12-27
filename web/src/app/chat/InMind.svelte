<script module lang="ts">
  import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
  import { MORE_IN_MIND } from "./models";

  const choices = [
    { value: "usual", label: "Usual" },
    { value: "more", label: "More" },
  ] as const;

  /** Whether each reply reads more of this story than usual. */
  export const keepsMore = ({ voice }: SavedRoleplay): boolean =>
    (voice.settings.context_tokens ?? 0) >= MORE_IN_MIND;
</script>

<script lang="ts">
  import Segments from "../../ui/Segments.svelte";
  import type { Playing } from "./playing.svelte";

  type Props = { playing: Playing; saved: SavedRoleplay };
  let { playing, saved }: Props = $props();

  /** What the engine sends at most if nothing is set. */
  const USUAL = 16_000;
  const tokens = (count: number) => count.toLocaleString("en");

  const value = $derived(keepsMore(saved) ? "more" : "usual");
  const readers = $derived(playing.readersOf(saved));
  /** Those for whom More changes nothing. */
  const small = $derived(readers.filter(({ reads }) => reads <= USUAL));
  /** Those that the user lets read more than that already. */
  const large = $derived(readers.filter(({ set }) => set !== null && set > MORE_IN_MIND));

  const choose = (now: "usual" | "more") =>
    playing.story.trySave([], (saved) => {
      const { context_tokens: _, ...settings } = saved.voice.settings;
      const more = now === "more" ? { context_tokens: MORE_IN_MIND } : {};
      return { ...saved, voice: { ...saved.voice, settings: { ...settings, ...more } } };
    });
</script>

<div class="mind">
  <strong>How much characters keep in mind</strong>
  <Segments label="How much characters keep in mind" options={choices} bind:value={() => value, (now) => void choose(now)} />
  <p>
    {#if value === "more"}
      Each reply reads more of the story, so less is forgotten. In a long story it costs about half as many tokens again.
    {:else}
      Enough for most stories. More forgets less, but in a long story each reply costs about half as many tokens again.
    {/if}
    {#each small as { name, reads } (name)}
      {name} reads {tokens(reads)} tokens at most here, so for it More changes nothing.
    {/each}
    {#each large as { name, set } (name)}
      You let {name} read up to {tokens(set!)} tokens. More would be less than that.
    {/each}
  </p>
</div>

<style>
  .mind {
    display: grid;
    justify-items: start;
    gap: 6px;
  }
  strong {
    font-weight: 600;
  }
  p {
    margin: 0;
    color: var(--mut);
    font-size: 14px;
    line-height: 1.4;
  }
</style>
