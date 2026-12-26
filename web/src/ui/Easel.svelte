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
    /** The picture it has now, until another is made or brought in. */
    now?: string;
    onshow: (src: string) => void;
    /** While one is being made: how far, from 0 to 1, or "waiting" when the service does not say. */
    working?: number | "waiting";
    onstop: () => void;
    onkeep: (src: string) => void;
    onagain: () => void;
    /** A file the person chose, dropped or pasted. Redraw it before using it. */
    onfile: (file: File) => void;
  };

  let { shape, made, shown, now, onshow, working, onstop, onkeep, onagain, onfile }: Props = $props();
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
    class={["canvas", "unlit", "darkroom", { over }]}
    role="group"
    aria-label="Picture"
    aria-busy={busy}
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
    {#if shown}<img src={shown} alt="Number {made.indexOf(shown) + 1} of {made.length}" class={{ dim: busy }} />
    {:else if now}<img src={now} alt="" class={{ dim: busy }} />{/if}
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
      <label for="{id}-file" class={{ over: now }}>
        {#if now}<span class="tag">The picture now</span>
        {:else}<Icon name="picture" size={34} /><span class="none">No picture yet</span>{/if}
        <b><Icon name="add" size={18} />Use a picture of your own</b>
        <span>Choose, drop or paste it here. No AI sees it.</span>
      </label>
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
    border-radius: var(--r-big);
    box-shadow: var(--low);
  }
  .arch .canvas {
    aspect-ratio: 1 / 1.1;
    border-radius: var(--r-pic);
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
  .canvas img {
    animation: fade 0.9s ease-out;
    transition: opacity 0.6s;
  }
  .canvas .dim {
    opacity: 0.25;
  }
  /* The lamp breathes while a picture is being made. */
  .canvas[aria-busy="true"] {
    animation: breathe 1.7s ease-in-out infinite alternate;
  }
  @keyframes breathe {
    from {
      --lamp: 0.7;
    }
    to {
      --lamp: 2;
    }
  }
  .under,
  label {
    position: relative;
    display: grid;
    align-content: center;
    justify-items: center;
    gap: 12px;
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
    gap: 6px;
    padding: 20px;
    text-align: center;
    cursor: pointer;
  }
  label > :global(svg) {
    color: var(--lamplight);
  }
  .none {
    margin-bottom: 8px;
    font: 700 21px/1.1 var(--head);
  }
  label b {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 44px;
    padding: 0 16px;
    border-radius: var(--r);
    background: var(--knob);
    box-shadow: var(--low);
    color: var(--onknob);
    transition: background-color var(--quick);
  }
  label:hover b {
    background: var(--knob-over);
  }
  label span:last-child {
    max-width: 230px;
    font-size: 14px;
  }
  /* Over the picture it has now: at the bottom, on a shade. */
  label.over {
    align-content: end;
    padding-top: 40%;
    background: linear-gradient(180deg, #0000 35%, color-mix(in srgb, var(--night) 88%, #0000) 78%);
  }
  .tag {
    padding: 2px 10px;
    border-radius: var(--r-pill);
    background: color-mix(in srgb, var(--night) 77%, #0000);
    font-size: 13px;
    font-weight: 700;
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
    border-radius: var(--r-tag);
  }
  .arch li button {
    width: 54px;
    height: 62px;
    border-radius: var(--r-pic);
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
