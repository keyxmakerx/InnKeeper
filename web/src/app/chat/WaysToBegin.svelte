<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import OptionCards from "../../ui/OptionCards.svelte";
  import { shortened } from "../characters/personas";
  import { openingMessage } from "./begin";
  import type { Story } from "./story.svelte";

  let { story }: { story: Story } = $props();

  const LINE = 160;
  const ways = $derived((story.saved?.openings ?? []).filter(({ text }) => text.trim()));
  let picked = $state<string>();
  const way = $derived(ways.find(({ id }) => id === picked) ?? ways[0]);
  let busy = $state(false);

  /** Whoever stands on the story's page as being there is there, and who speaks too. */
  async function begin() {
    const { saved, persona } = story;
    if (!saved || !persona || !way) return;
    busy = true;
    const { speaker } = way;
    const cast = saved.cast.flatMap(({ piece }) => story.pieces.get(piece) ?? []);
    const here = new Set([saved.playing, ...story.stage]);
    if (cast.some(({ id }) => id === speaker)) here.add(speaker!);
    const first = openingMessage(saved, way, persona, cast, { known: [...here] });
    await story.trySave([first], (now) => ({
      ...now,
      newest: first.id,
      cast: now.cast.map((one) => (one.piece === speaker ? { ...one, place: "stage" } : one)),
    }));
    busy = false;
  }
</script>

<!-- For a story in which nothing has been said, and which has first words to choose from. -->
{#if way}
  <div class="ways">
    <OptionCards
      label="How it begins"
      options={ways.map(({ id, title, text }, index) => ({
        value: id,
        label: title || `Opening ${index + 1}`,
        about: shortened(text, LINE),
      }))}
      bind:value={() => way.id, (id) => (picked = id)}
    />
    <div><Button look="main" icon="play" {busy} onclick={begin}>Begin like this</Button></div>
  </div>
{/if}

<style>
  .ways {
    display: grid;
    gap: 14px;
    margin-block: 14px;
  }
</style>
