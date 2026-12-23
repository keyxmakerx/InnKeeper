<script lang="ts">
  import StoryNote from "../../ui/StoryNote.svelte";
  import type { Aloud } from "./aloud.svelte";
  import { NARRATOR } from "./script";

  let { aloud }: { aloud: Aloud } = $props();

  const voices = { label: "Voices", onclick: () => (aloud.open = true) };
  const stop = { label: "Stop reading", onclick: () => aloud.stop() };
  const who = $derived.by(() => {
    const { part } = aloud;
    if (!part) return "Getting the voice ready.";
    if (part.who === NARRATOR) return "The narrator is heard.";
    const person = aloud.tale.people.find(({ id }) => id === part.who);
    return `${person?.name ?? "Someone"} is heard.`;
  });
</script>

<!-- While a message is read, and when that failed. -->
{#if aloud.problem && !aloud.open}
  <StoryNote text="Not read aloud. {aloud.problem}" action={voices} />
{:else if aloud.now && !aloud.open}
  <StoryNote text={who} action={stop} also={voices} />
{/if}
