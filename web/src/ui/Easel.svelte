<script lang="ts">
  import Button from "./Button.svelte";
  import Icon from "./Icon.svelte";

  type Props = {
    /** A character stands in an arch, a place or a moment in a rectangle. */
    shape: "arch" | "wide";
    /** What was made so far. Addresses made from the pictures' bytes. */
    made: readonly string[];
    /** The one being looked at. */
    shown: string | undefined;
    onshow: (src: string) => void;
    /** While one is being made: how far, from 0 to 1, or "waiting" when the service does not say. */
    working?: number | "waiting";
    onstop: () => void;
    onkeep: (src: string) => void;
    onagain: () => void;
    /** A file the person chose, dropped or pasted. Redraw it before using it. */
    onfile: (file: File) => void;
  };

  let { shape, made, shown, onshow, working, onstop, onkeep, onagain, onfile }: Props = $props();
  const id = $props.id();
  let input: HTMLInputElement;
  let easel: HTMLElement;
  let over = $state(false);
  const busy = $derived(working !== undefined);

  // The button that starts it can stand far below.
  $effect(() => {
    if (busy) easel.scrollIntoView({ block: "nearest" });
  });

  function take(files: FileList | undefined | null) {
    const file = [...(files ?? [])].find((one) => one.type.startsWith("image/"));
    if (file) onfile(file);
  }
</script>

<svelte:window
  onpaste={(event) => {
    if (!busy && event.clipboardData?.files.length) take(event.clipboardData.files);
  }}
/>

<!-- Where a picture is made, or brought in. Nothing is kept before `onkeep`. -->
<div class={["easel", shape]} bind:this={easel}>
  <div
    class={["canvas", { over }]}
    role="group"
    aria-label="Picture"
    ondragover={(event) => {
      event.preventDefault();
      over = true;
    }}
    ondragleave={() => (over = false)}
    ondrop={(event) => {
      event.preventDefault();
      over = false;
      if (!busy) take(event.dataTransfer?.files);
    }}
  >
    {#if shown}<img src={shown} alt="Number {made.indexOf(shown) + 1} of {made.length}" class={{ dim: busy }} />{/if}
    {#if busy}
      <div class="under">
        <p role="status">Being made</p>
        {#if working === "waiting"}
          <progress aria-label="Being made"></progress>
          <p class="long">This can take a few minutes. You can stop at any time.</p>
        {:else}<progress value={working} max="1" aria-label="Being made"></progress>{/if}
        <Button small onclick={onstop}>Stop</Button>
      </div>
    {:else if !shown}
      <label for="{id}-file"><Icon name="add" size={26} /><b>Use a picture of your own</b><span>Choose, drop or paste it here. No AI sees it.</span></label>
    {/if}
  </div>
  <input bind:this={input} id="{id}-file" class="unseen" type="file" accept="image/png,image/jpeg,image/webp,image/gif" aria-label="Use a picture of your own" onchange={() => { take(input.files); input.value = ""; }} />
  {#if made.length > 1}
    <ul aria-label="Made so far">
      {#each made as src, index (index)}
        <li><button type="button" aria-label="Number {index + 1}" aria-pressed={src === shown} onclick={() => onshow(src)}><img {src} alt="" /></button></li>
      {/each}
    </ul>
  {/if}
  {#if shown && !busy}
    <div class="do">
      <Button look="main" icon="done" onclick={() => onkeep(shown)}>Keep this one</Button>
      <Button icon="retry" onclick={onagain}>Another</Button>
      <Button onclick={() => input.click()}>My own</Button>
    </div>
    <p class="mut">What you do not keep is gone once you leave.</p>
  {/if}
</div>

<style>
  .easel {
    scroll-margin: 20px;
  }
  .canvas {
    position: relative;
    display: grid;
    overflow: hidden;
    aspect-ratio: 16 / 9.5;
    border-radius: 6px;
    background: var(--wine);
    color: var(--onwine);
  }
  .arch .canvas {
    aspect-ratio: 1 / 1.1;
    border-radius: 400px 400px 6px 6px;
  }
  .over {
    outline: 3px dashed var(--acc);
    outline-offset: 3px;
  }
  .easel:has(input:focus-visible) .canvas {
    outline: 2px solid var(--acc);
    outline-offset: 2px;
  }
  .canvas img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-position: 50% 0;
  }
  .canvas .dim {
    opacity: 0.25;
  }
  .under,
  label {
    position: relative;
    display: grid;
    align-content: center;
    justify-items: center;
    gap: 12px;
  }
  .under :global(button) {
    border-color: #ffffff90;
    color: #fff;
  }
  .under :global(button:hover) {
    background: #ffffff26;
  }
  progress {
    width: 60%;
    height: 6px;
    accent-color: var(--lamplight);
  }
  .long {
    max-width: 210px;
    font-size: 14px;
    text-align: center;
  }
  label {
    gap: 4px;
    padding: 20px;
    text-align: center;
    cursor: pointer;
  }
  label:hover b {
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  label span {
    max-width: 210px;
    font-size: 14px;
  }
  ul {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 12px;
  }
  li button {
    display: block;
    width: 88px;
    height: 54px;
    overflow: hidden;
    border-radius: 4px;
  }
  .arch li button {
    width: 54px;
    height: 62px;
    border-radius: 40px 40px 3px 3px;
  }
  li img {
    width: 100%;
    height: 100%;
    object-position: 50% 0;
  }
  li [aria-pressed="true"] {
    outline: 3px solid var(--acc);
    outline-offset: 2px;
  }
  .do {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    margin: 14px 0 6px;
  }
  .mut {
    color: var(--mut);
    font-size: 14px;
  }
  @media (max-width: 640px) {
    .arch .canvas {
      width: 72%;
      margin: 0 auto;
    }
    .arch ul {
      justify-content: center;
    }
  }
</style>
