<script module lang="ts">
  import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
  import { LESS_IN_MIND, MORE_IN_MIND } from "./models";

  const choices = [
    { value: "less", label: "Less" },
    { value: "usual", label: "Usual" },
    { value: "more", label: "More" },
  ] as const;
  type InMind = (typeof choices)[number]["value"];
  const TOKENS: Partial<Record<InMind, number>> = { less: LESS_IN_MIND, more: MORE_IN_MIND };

  /** How much of this story each reply reads. */
  export function inMind({ voice }: SavedRoleplay): InMind {
    const set = voice.settings.context_tokens;
    if (!set) return "usual";
    return set <= LESS_IN_MIND ? "less" : set >= MORE_IN_MIND ? "more" : "usual";
  }
</script>

<script lang="ts">
  import Segments from "../../ui/Segments.svelte";
  import { SCRIBE } from "../ai/jobs";
  import type { Playing } from "./playing.svelte";

  type Props = { playing: Playing; saved: SavedRoleplay };
  let { playing, saved }: Props = $props();

  /** What the engine sends at most if nothing is set. */
  const USUAL = 16_000;
  const tokens = (count: number) => count.toLocaleString("en");

  const value = $derived(inMind(saved));
  const readers = $derived(playing.readersOf(saved));
  /** Those for whom More changes nothing. */
  const small = $derived(readers.filter(({ reads }) => reads <= USUAL));
  /** Those that the user lets read more than what is chosen here, or than More. */
  const large = $derived(readers.filter(({ set }) => set !== null && set > (TOKENS[value] ?? MORE_IN_MIND)));

  const choose = (now: InMind) =>
    playing.story.trySave([], (saved) => {
      const { context_tokens: _, ...settings } = saved.voice.settings;
      const set = TOKENS[now];
      const chosen = set ? { context_tokens: set } : {};
      return { ...saved, voice: { ...saved.voice, settings: { ...settings, ...chosen } } };
    });
</script>

<div class="mind">
  <strong>How much characters keep in mind</strong>
  <Segments label="How much characters keep in mind" options={choices} bind:value={() => value, (now) => void choose(now)} />
  <p>
    {#if value === "more"}
      Each reply reads more of the story, so less is forgotten. In a long story it costs about half as many tokens again.
    {:else if value === "less"}
      In a long story each reply costs about 40% fewer tokens, and characters forget small things sooner.
      {#if !saved.memory.on}
        The {SCRIBE} is switched off in this story, so nothing is written down of what no longer fits.
      {/if}
    {:else}
      Enough for most stories. When you ask somebody about something from long ago, an AI that can read much gets more of the old story, only for that reply. More does so for every reply, but in a long story each reply costs about half as many tokens again. Less saves tokens, but characters forget small things sooner.
    {/if}
    {#each small as { name, reads } (name)}
      {name} reads {tokens(reads)} tokens at most here, so for it {reads <= LESS_IN_MIND ? "this" : "More"} changes nothing.
    {/each}
    {#each large as { name, set } (name)}
      You let {name} read up to {tokens(set!)} tokens. {value === "less" ? "Here it reads less than that." : "More would be less than that."}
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
