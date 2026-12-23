<script lang="ts">
  import type { Snippet } from "svelte";
  import type { Narrator } from "../../../protocol/Narrator";
  import type { NarratorTurn } from "../../../protocol/NarratorTurn";
  import OptionCards from "../../../ui/OptionCards.svelte";
  import Segments from "../../../ui/Segments.svelte";
  import TextArea from "../../../ui/TextArea.svelte";

  type Props = {
    narrator: Narrator;
    onchange: (narrator: Narrator, typing?: boolean) => void;
    /** Which model the narrator writes with, where one can be picked. */
    children?: Snippet;
  };
  let { narrator, onchange, children }: Props = $props();

  const style = $derived(narrator.style);
  const styleName = $derived(typeof style === "object" ? "beside_cast" : style);
  const speaks = $derived(typeof style === "object" ? style.beside_cast.speaks : "when_needed");

  function setStyle(name: "none" | "beside_cast" | "voices_everyone", speaks: NarratorTurn) {
    onchange({ ...narrator, style: name === "beside_cast" ? { beside_cast: { speaks } } : name });
  }
</script>

<OptionCards
  label="Who tells the story"
  options={[
    {
      value: "beside_cast",
      label: "A narrator beside the cast",
      about: "Describes the world. Each character speaks for themselves.",
    },
    {
      value: "voices_everyone",
      label: "The narrator plays everyone",
      about: "One model writes the whole scene. Cheaper with a large cast.",
    },
    { value: "none", label: "No narrator", about: "Only the characters speak." },
  ]}
  bind:value={() => styleName, (name) => setStyle(name, speaks)}
/>
{#if styleName === "beside_cast"}
  <div class="row">
    <h3>Speaks</h3>
    <Segments
      label="When the narrator speaks"
      options={[
        { value: "when_needed", label: "When needed" },
        { value: "first_each_round", label: "First" },
        { value: "last_each_round", label: "Last" },
        { value: "when_asked", label: "When asked" },
      ]}
      bind:value={() => speaks, (speaks) => setStyle("beside_cast", speaks)}
    />
  </div>
{/if}
{#if styleName !== "none"}
  <div class="more">
    {@render children?.()}
    <TextArea
      label="How the narrator tells it"
      hint="Added to InnKeeper's own instructions. Only the narrator reads it."
      bind:value={
        () => narrator.instructions, (instructions) => onchange({ ...narrator, instructions }, true)
      }
    />
  </div>
{/if}

<style>
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 16px;
  }
  .more {
    display: grid;
    gap: 18px;
  }
  .row,
  .more {
    max-width: 620px;
    margin-top: 18px;
  }
</style>
