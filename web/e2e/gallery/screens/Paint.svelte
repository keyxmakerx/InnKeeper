<script lang="ts">
  import Easel from "../../../src/ui/Easel.svelte";
  import Icon from "../../../src/ui/Icon.svelte";
  import Button from "../../../src/ui/Button.svelte";
  import Notice from "../../../src/ui/Notice.svelte";
  import Segments from "../../../src/ui/Segments.svelte";
  import Select from "../../../src/ui/Select.svelte";
  import Switch from "../../../src/ui/Switch.svelte";
  import TextArea from "../../../src/ui/TextArea.svelte";
  import { toast } from "../../../src/ui/toasts.svelte.ts";
  import { art } from "../faces";
  import { lantern } from "./data";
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
  let done = $state<number>();
  let timer: ReturnType<typeof setInterval> | undefined;
  const names: Record<string, string> = { home: "Painter at home", server: "Harbour Pictures" };

  function change(next: What) {
    clearInterval(timer);
    [text, made, shown, done] = [words[next], [], undefined, undefined];
  }
  function make() {
    done = 0;
    clearInterval(timer);
    timer = setInterval(() => {
      done = (done ?? 0) + 0.07;
      if (done < 1) return;
      clearInterval(timer);
      done = undefined;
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
    <Easel shape={what === "face" ? "arch" : "wide"} {made} {shown} working={done} onshow={(src) => (shown = src)}
      onstop={() => { clearInterval(timer); done = undefined; }} onkeep={() => toast(what === "moment" ? "Added to the story" : "Kept", () => {})} onagain={make}
      onfile={() => toast("In the app, your picture stands here now")} />
    <div class="words">
      <TextArea label="What {names[service]} is told" rows={6} bind:value={text} hint={what === "moment" ? "Quill 70B wrote this from what is on your screen. Change it before it goes anywhere." : "From the sections that everyone may read. Change what you like."} />
      <Select label="Painted by" bind:value={service} options={[{ value: "home", label: "Painter, on your own computer" }, { value: "server", label: "Harbour Pictures, offered here" }]} hint={service === "home" ? "It stays on your computer." : "Harbour Pictures gets this text, and nothing else of the story. 12 of 20 left today."} />
      <Switch label="May be intimate" hint="Needs an age of 18 or over for everyone in it." bind:checked={intimate} />
      <p class="added"><Icon name="lock" size={16} /><span>Always added: “Everyone shown is an adult.{intimate ? "" : " Nothing intimate."}”</span></p>
      {#if !shown || done !== undefined}<div><Button look="main" busy={done !== undefined} onclick={make}>Paint it with {names[service]}</Button></div>{/if}
      {#if service === "server" && !made.length}<Notice title="New for this story">Harbour Pictures has not read anything of this story yet. Painting tells it what is written above.</Notice>{/if}
    </div>
  </div>
</div>

<style>
  .page { max-width: 980px; }
  .kinds { margin: 14px 0 22px; }
  .cols { display: grid; grid-template-columns: minmax(0, 1.25fr) minmax(280px, 1fr); gap: 32px; align-items: start; }
  .cols.face { grid-template-columns: 340px minmax(280px, 1fr); }
  .words { display: grid; gap: 18px; }
  .added { display: flex; gap: 8px; color: var(--mut); font-size: 14px; }
  .added :global(svg) { flex: none; margin-top: 2px; }
  @media (max-width: 640px) { .cols, .cols.face { grid-template-columns: minmax(0, 1fr); gap: 20px; } }
</style>
