<script lang="ts">
  import { onDestroy } from "svelte";
  import type { StoryColours } from "../../protocol/StoryColours";
  import { strengths, toPick } from "../../ui/picture";
  import Slider from "../../ui/Slider.svelte";
  import Switch from "../../ui/Switch.svelte";

  type Props = {
    value: StoryColours | null;
    /** What is picked and not saved yet. The page shows it at once. */
    moved: StoryColours | null | undefined;
    /** Is through once it is saved. */
    onchange: (to: StoryColours | null) => Promise<unknown>;
  };
  let { value, moved = $bindable(), onchange }: Props = $props();

  const now = $derived(moved === undefined ? value : moved);
  let timer: ReturnType<typeof setTimeout> | undefined;
  async function save() {
    clearTimeout(timer);
    timer = undefined;
    const mine = moved;
    if (mine === undefined) return;
    await onchange(mine);
    if (moved === mine) moved = undefined;
  }
  onDestroy(() => {
    if (timer !== undefined) void save();
  });
  function move(part: Partial<StoryColours>) {
    if (!now) return;
    moved = { ...now, ...part };
    // A slider passes many numbers on its way.
    clearTimeout(timer);
    timer = setTimeout(save, 400);
  }
  function follow(on: boolean) {
    moved = on ? null : toPick();
    void save();
  }

  /** Where each colour ends on the way around, for whoever hears the number. */
  const names = [
    [12, "Pink"],
    [42, "Red"],
    [72, "Orange"],
    [112, "Yellow"],
    [165, "Green"],
    [225, "Teal"],
    [272, "Blue"],
    [325, "Violet"],
    [360, "Pink"],
  ] as const;
  const nameOf = (hue: number) => names.find(([end]) => hue < end)?.[1] ?? "Pink";
</script>

<fieldset>
  <legend>Colours of the page</legend>
  <Switch
    label="From the picture"
    hint="The page takes the colours of the picture behind the story."
    bind:checked={() => !now, follow}
  />
  {#if now}
    <Slider label="The room" min={0} max={359} format={nameOf} bind:value={() => now.room, (room) => move({ room })} />
    <Slider label="Its light" min={0} max={359} format={nameOf} bind:value={() => now.light, (light) => move({ light })} />
    <Slider
      label="How strong"
      min={strengths.least}
      max={strengths.most}
      step={5}
      format={(percent) => `${percent}%`}
      bind:value={() => now.strength, (strength) => move({ strength })}
    />
    <p>Only you see these colours, in this story.</p>
  {/if}
</fieldset>

<style>
  legend {
    margin-bottom: 4px;
    font: 600 var(--label-size) / 1.3 var(--knob-font);
  }
  p {
    color: var(--mut);
    font-size: 14px;
  }
</style>
