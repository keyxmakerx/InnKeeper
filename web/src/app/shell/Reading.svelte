<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import Slider from "../../ui/Slider.svelte";
  import Switch from "../../ui/Switch.svelte";
  import { textSizes } from "../../ui/theme";
  import { pace, paces, Reading } from "../chat/reading.svelte";
  import { chooseMovement, chooseTextSize, savedMovement, savedTextSize } from "./theme";

  const SAMPLE =
    "Marta sets the lamp down very carefully. “That door has been nailed shut since spring,” she says, and does not look at it.";

  let size = $state(savedTextSize());
  const inWords = (size: number) => (size === 1 ? "Normal" : `${Math.round(size * 100)}%`);
  let moves = $state(savedMovement());

  // The example appears the way a reply does, each time the speed is changed.
  const reading = new Reading(() => pace.speed);
  const shown = $derived(reading.textOf("sample", SAMPLE));
  let first = true;
  $effect(() => {
    void pace.at;
    if (first) return void (first = false);
    untrack(() => {
      reading.show("sample");
      reading.come("sample", SAMPLE);
    });
  });
  onDestroy(() => reading.close());
</script>

<header>
  <h1>Reading</h1>
  <p class="mut">Only for this device, and in every story.</p>
</header>
<!-- What is still to come keeps its room, so that nothing below moves. -->
<p class="sample">{shown}<span class="rest" aria-hidden="true">{SAMPLE.slice(shown.length)}</span></p>
<Slider
  label="Size of the text"
  min={textSizes.least}
  max={textSizes.most}
  step={textSizes.step}
  format={inWords}
  bind:value={size}
  oninput={() => chooseTextSize(size)}
/>
<Slider
  label="How fast replies appear"
  hint="The next one waits until you have had time to read."
  min={0}
  max={paces.length - 1}
  format={(at) => paces[at]!.name}
  bind:value={pace.at}
/>
<Switch
  label="Movement"
  hint="Things glide, rise and slide into place."
  bind:checked={moves}
  onchange={() => chooseMovement(moves)}
/>

<style>
  .mut {
    color: var(--mut);
    font-size: 14px;
  }
  .sample {
    padding: 16px 18px 18px;
    border-radius: var(--r-big);
    background: var(--soft);
    font: 500 calc(19px * var(--told-scale)) / 1.45 var(--told);
  }
  .rest {
    visibility: hidden;
  }
</style>
