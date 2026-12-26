<script lang="ts">
  import OptionCards from "../../ui/OptionCards.svelte";
  import Segments from "../../ui/Segments.svelte";
  import { type Lines, type Look, lookNames, looks } from "../../ui/theme";
  import { chooseLines, chooseLook, chooseTheme, savedLook, savedTheme } from "./theme";

  const lookCards = looks.map((value) => ({ value, ...lookNames[value] }));
  const lineKinds = [
    { value: "text", label: "Text" },
    { value: "cards", label: "Cards" },
    { value: "bubbles", label: "Bubbles" },
  ] as const;
  const themes = [
    { value: "system", label: "Device" },
    { value: "picture", label: "Story" },
    { value: "light", label: "Light" },
    { value: "dark", label: "Dark" },
  ] as const;

  /** The page knows, also when nobody has picked yet. */
  const linesNow = () => document.documentElement.dataset.lines as Lines;
  let look = $state(savedLook());
  let lines = $state(linesNow());
  let theme = $state(savedTheme());

  function pickLook(to: Look) {
    chooseLook(to);
    lines = linesNow();
  }
</script>

<header>
  <h1>How it looks</h1>
  <p class="mut">Only for this device.</p>
</header>
<div class="looks">
  <OptionCards label="Look" options={lookCards} bind:value={look} onchange={pickLook} />
</div>
<!-- The names are read aloud with the choices themselves. -->
<div class="choice">
  <p class="name" aria-hidden="true">Lines of a story</p>
  <Segments label="Lines of a story" options={lineKinds} bind:value={lines} onchange={chooseLines} />
</div>
<div class="choice">
  <p class="name" aria-hidden="true">Light or dark</p>
  <Segments label="Light or dark" options={themes} bind:value={theme} onchange={chooseTheme} />
  <p class="mut">
    With “Story” it is light when the picture of your story is bright. The colours follow that picture
    either way.
  </p>
</div>

<style>
  .mut {
    color: var(--mut);
    font-size: 14px;
  }
  /* Too narrow for two beside each other, which would leave the third alone. */
  .looks {
    max-width: 420px;
  }
  .choice {
    display: grid;
    justify-items: start;
    gap: 8px;
  }
  .name {
    font: 600 var(--label-size) / 1.3 var(--knob-font);
  }
</style>
