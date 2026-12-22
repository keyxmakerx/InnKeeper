<script lang="ts">
  import Button from "../../../src/ui/Button.svelte";
  import Icon from "../../../src/ui/Icon.svelte";
  import Notice from "../../../src/ui/Notice.svelte";
  import Segments from "../../../src/ui/Segments.svelte";
  import Select from "../../../src/ui/Select.svelte";
  import Switch from "../../../src/ui/Switch.svelte";
  import TextArea from "../../../src/ui/TextArea.svelte";
  import { toast } from "../../../src/ui/toasts.svelte.ts";
  import { art } from "../faces";
  import { faces, lantern } from "./data";
  import circus from "./art/circus.webp";
  import ilse from "./art/ilse.webp";
  import marrow from "./art/marrow-street.webp";

  type What = "face" | "scene" | "moment";
  const whats = [{ value: "face", label: "A portrait" }, { value: "scene", label: "A place" }, { value: "moment", label: "This moment" }] as const;
  const words: Record<What, string> = {
    face: "Ilse, a woman of forty. Ash-blonde hair under a hood, a scar across one eyebrow, a dark green coat. Lamp light from the left. Painted, head and shoulders.",
    scene: "A crooked inn at night in deep snow, one warm window, a brass lamp over the door. Mountains behind it. Painted, wide.",
    moment: "The common room of an inn, late at night. A copper-haired innkeeper leans on the bar. A pale man in a black waistcoat turns an empty glass. Snow on the floor by the door.",
  };
  const pictures: Record<What, string[]> = { face: [ilse, art.ilse], scene: [lantern.src, marrow, circus], moment: [marrow, lantern.src, circus] };

  let what = $state<What>("face");
  let text = $state(words.face);
  let service = $state("home");
  let intimate = $state(false);
  let made = $state<string[]>([]);
  let shown = $state<string>();
  let done = $state(0);
  let canvas: HTMLElement;
  let timer: ReturnType<typeof setInterval> | undefined;
  const names: Record<string, string> = { home: "Painter at home", server: "Harbour Pictures" };

  function change(next: What) {
    clearInterval(timer);
    [text, made, shown, done] = [words[next], [], undefined, 0];
  }
  function make() {
    canvas.scrollIntoView({ block: "nearest" });
    done = 1;
    clearInterval(timer);
    timer = setInterval(() => {
      done += 7;
      if (done < 100) return;
      clearInterval(timer);
      done = 0;
      const next = pictures[what][made.length % pictures[what].length]!;
      made.push(next);
      shown = next;
    }, 130);
  }
  $effect(() => () => clearInterval(timer));
</script>

<div class="page">
  <h1>A picture for {what === "face" ? "Ilse" : what === "scene" ? "the inn" : "this moment"}</h1>
  <div class="kinds"><Segments label="What it shows" options={whats} bind:value={what} onchange={change} /></div>
  <div class={["cols", what]}>
    <div class="easel">
      <div class="canvas" bind:this={canvas}>
        {#if shown}<img src={shown} alt="The new one" class={{ old: done }} />{/if}
        {#if done}
          <div class="under"><p role="status">Being painted, {Math.min(done, 99)}%</p><progress value={done} max="100" aria-label="Progress"></progress><Button small onclick={() => { clearInterval(timer); done = 0; }}>Stop</Button></div>
        {:else if !shown}
          <button type="button" class="drop" onclick={() => toast("Choose a file from your device")}>
            <Icon name="add" size={26} /><b>Use a picture of your own</b><span>Choose, drop or paste it here. No AI sees it.</span>
          </button>
        {/if}
      </div>
      {#if made.length}
        <ul>{#each made as src, index (index)}<li><button type="button" aria-label="Try {index + 1}" aria-pressed={src === shown} onclick={() => (shown = src)}><img {src} alt="" /></button></li>{/each}</ul>
      {/if}
      {#if shown && !done}
        <div class="row"><Button look="main" icon="done" onclick={() => toast(what === "moment" ? "Added to the story" : "Kept", () => {})}>Keep this one</Button><Button icon="retry" onclick={make}>Another</Button></div>
        <p class="mut">The others are gone once you leave.</p>
      {/if}
    </div>
    <div class="words">
      <TextArea label="What {names[service]} is told" rows={6} bind:value={text} hint={what === "moment" ? "Quill 70B wrote this from what is on your screen. Change it before it goes anywhere." : "From the sections that everyone may read. Change what you like."} />
      <Select label="Painted by" bind:value={service} options={[{ value: "home", label: "Painter, on your own computer" }, { value: "server", label: "Harbour Pictures, offered here" }]} hint={service === "home" ? "It stays on your computer." : "Harbour Pictures gets this text, and nothing else of the story. 12 of 20 left today."} />
      <Switch label="May be intimate" hint="Needs an age of 18 or over for everyone in it." bind:checked={intimate} />
      <p class="added"><Icon name="lock" size={16} /><span>Always added: “Everyone shown is an adult.{intimate ? "" : " Nothing intimate."}”</span></p>
      {#if !shown || done}<div><Button look="main" busy={done > 0} onclick={make}>Paint it with {names[service]}</Button></div>{/if}
      {#if service === "server" && !made.length}<Notice title="New for this story">Harbour Pictures has not read anything of this story yet. Painting tells it what is written above.</Notice>{/if}
    </div>
  </div>
</div>

<style>
  .page { max-width: 980px; }
  .kinds { margin: 14px 0 22px; }
  .cols { display: grid; grid-template-columns: minmax(0, 1.25fr) minmax(280px, 1fr); gap: 32px; align-items: start; }
  .cols.face { grid-template-columns: 340px minmax(280px, 1fr); }
  .canvas { position: relative; scroll-margin: 20px; display: grid; overflow: hidden; aspect-ratio: 16 / 9.5; border-radius: 6px; background: var(--wine); color: #fff; }
  .face .canvas { aspect-ratio: 1 / 1.1; border-radius: 400px 400px 6px 6px; }
  .canvas img { position: absolute; inset: 0; width: 100%; height: 100%; object-position: 50% 0; }
  .canvas .old { opacity: 0.25; }
  .under { position: relative; display: grid; align-content: center; justify-items: center; gap: 12px; }
  .under :global(button) { color: #fff; border-color: #ffffff90; }
  .under :global(button:hover) { background: #ffffff26; }
  progress { width: 60%; height: 6px; appearance: none; border: 0; border-radius: 3px; overflow: hidden; background: #ffffff30; accent-color: var(--lamplight); }
  progress::-webkit-progress-bar { background: #ffffff30; }
  progress::-webkit-progress-value { background: var(--lamplight); }
  progress::-moz-progress-bar { background: var(--lamplight); }
  .drop { display: grid; align-content: center; justify-items: center; gap: 4px; padding: 20px; color: var(--onwine); text-align: center; }
  .drop:hover b { text-decoration: underline; }
  .drop span { max-width: 210px; font-size: 14px; }
  ul { display: flex; gap: 8px; margin-top: 12px; }
  li button { overflow: hidden; width: 88px; height: 54px; border-radius: 4px; }
  .face li button { width: 54px; height: 62px; border-radius: 40px 40px 3px 3px; }
  li img { width: 100%; height: 100%; object-position: 50% 0; }
  li button[aria-pressed="true"] { outline: 3px solid var(--acc); outline-offset: 2px; }
  .row { display: flex; flex-wrap: wrap; gap: 10px; margin: 14px 0 6px; }
  .words { display: grid; gap: 18px; }
  .mut { color: var(--mut); font-size: 14px; }
  .added { display: flex; gap: 8px; color: var(--mut); font-size: 14px; }
  .added :global(svg) { flex: none; margin-top: 2px; }
  @media (max-width: 640px) { .cols, .cols.face { grid-template-columns: minmax(0, 1fr); gap: 20px; } .face .canvas { width: 72%; margin: 0 auto; } .face ul { justify-content: center; } }
</style>
