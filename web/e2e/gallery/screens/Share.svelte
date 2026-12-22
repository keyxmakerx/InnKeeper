<script lang="ts">
  import Button from "../../../src/ui/Button.svelte";
  import Icon from "../../../src/ui/Icon.svelte";
  import Notice from "../../../src/ui/Notice.svelte";
  import Portrait from "../../../src/ui/Portrait.svelte";
  import Segments from "../../../src/ui/Segments.svelte";
  import Switch from "../../../src/ui/Switch.svelte";
  import { toast } from "../../../src/ui/toasts.svelte.ts";
  import { faces, lantern } from "./data";

  const cast = [faces.wren, faces.ivo, faces.ottoline, faces.tam];
  let messages = $state(false);
  let nameless = $state(true);
  let note = $state(false);
  let sexual = $state<"no" | "yes" | "">("");
  let ages = $state([41, 34, 52, undefined as number | undefined]);
  let adults = $state(false);
  let link = $state(false);
  let stopped = $state(false);
  let copied = $state(false);
  const young = $derived(sexual === "yes" && ages.some((age) => age === undefined || age < 18));
  const ready = $derived(sexual === "no" || (sexual === "yes" && !young && adults));
</script>

<div class="page">
  <a class="back" href="#list"><Icon name="back" size={18} />{lantern.title}</a>
  {#if link}
    <h1>Pass this on</h1>
    <div class={["ticket", { stopped }]}>
      <img src={lantern.src} alt="" />
      <div>
        <h2>{lantern.title}</h2>
        {#if stopped}
          <p>Stopped. The link leads nowhere now.</p>
        {:else}
          <code>inn.example/#share=q7Vt…9fKe</code>
          <p class="once"><b>Opens once</b><span>Ends on 29 December</span></p>
          <div class="row">
            <Button look="main" icon="copy" onclick={() => { copied = true; toast("Link copied"); }}>{copied ? "Copied" : "Copy link"}</Button>
            <Button onclick={() => (stopped = true)}>Stop it</Button>
          </div>
        {/if}
      </div>
    </div>
    <p>Send it any way you like. Whoever opens it first gets the copy, and can pass it on. Nobody who runs this server can read it, unless the person who gets it reports it.</p>
    <section>
      <h2>What you have shared</h2>
      <ul class="shares">
        <li><b>{lantern.title}</b><span>{stopped ? "Stopped" : "Waiting. Ends in 7 days"}</span></li>
        <li><b>Captain Osric</b><span class="ok"><Icon name="done" size={15} />Opened on 18 December</span></li>
        <li><b>Slack Tide</b><span>Ended without being opened</span></li>
      </ul>
    </section>
    <Button onclick={() => { link = false; stopped = false; copied = false; }}>Share something else</Button>
  {:else}
    <h1>Share with one person</h1>
    <p>They get a copy of their own. Nothing is published, and what either of you changes later stays separate.</p>

    <section>
      <h2>What goes along</h2>
      <div class="always">
        <span class="faces">{#each cast as one (one.name)}<Portrait {...one} size="small" />{/each}</span>
        <p><b>The story</b><br /><span class="mut">4 characters, 8 places and things, 2 events, 3 ways to begin</span></p>
        <Icon name="done" />
      </div>
      <div class="ticks">
        <Switch label="What happened so far" hint="212 messages, as you see them now. Not the ones you hid, and nothing said out of character." bind:checked={messages} />
        {#if messages}
          <div class="inner">
            <Switch label="Without the name you play" hint="“Mara” becomes the name of whoever reads it. Found 64 times." bind:checked={nameless} />
            {#if nameless}<p class="mut">Still there in 1 place: “the Hollins girl”. <button type="button" onclick={() => toast("Shows the message")}>Show</button></p>{/if}
          </div>
        {/if}
        <Switch label="My notes to the AI" hint="Your note for this story and your own instructions." bind:checked={note} />
      </div>
      <p class="mut">2 sections that no AI reads stay with you.</p>
    </section>

    <section>
      <h2>Is anything in it sexual?</h2>
      <p class="mut">They are told before they open it. Nobody else is.</p>
      <Segments label="Is anything in it sexual?" options={[{ value: "no", label: "No" }, { value: "yes", label: "Yes" }]} bind:value={sexual} />
      {#if sexual === "yes"}
        <div class="ages">
          <p><b>Then everyone has to be 18 or over.</b></p>
          {#each cast as one, index (one.name)}
            <label><Portrait {...one} size="small" /><span>{one.name}</span><input class="control" type="number" inputmode="numeric" min="0" aria-label="Age of {one.name}" bind:value={ages[index]} /></label>
          {/each}
          <Switch look="box" label="So is everyone who appears only in the messages" bind:checked={adults} />
        </div>
      {/if}
    </section>

    <section class="end">
      <Notice>It works once and ends after 7 days. If the person who gets it reports it, whoever runs this server can read this one copy.</Notice>
      <div><Button look="main" icon="share" disabled={!ready} onclick={() => (link = true)}>Make the link</Button></div>
    </section>
  {/if}
</div>

<style>
  .page { max-width: 680px; }
  .back { display: inline-flex; align-items: center; gap: 6px; min-height: 44px; color: var(--ink); font-weight: 600; text-decoration: none; }
  h1 { margin-bottom: 12px; }
  section { display: grid; gap: 10px; padding-top: 32px; justify-items: start; }
  section > :global(*) { max-width: 100%; }
  .always { display: flex; align-items: center; gap: 14px; width: 100%; padding: 12px 14px; border-radius: var(--r); background: var(--panel); }
  .always p { flex: 1; }
  .always > :global(svg) { flex: none; color: var(--ok); }
  .faces { display: flex; }
  .faces > :global(* + *) { margin-left: -12px; }
  .ticks { display: grid; gap: 16px; width: 100%; padding: 8px 0; }
  .inner { display: grid; gap: 8px; margin-left: 20px; padding-left: 16px; border-left: 3px solid var(--line); }
  .inner button { min-height: 32px; color: var(--acc); font-weight: 600; text-decoration: underline; }
  .mut { color: var(--mut); font-size: 15px; }
  .ages { display: grid; gap: 8px; width: 100%; margin-top: 8px; }
  label { display: flex; align-items: center; gap: 12px; }
  label span { flex: 1; }
  label input { width: 90px; }
  .ticket { display: grid; grid-template-columns: 200px minmax(0, 1fr); margin: 6px 0 16px; overflow: hidden; border: 1.5px solid var(--edge); border-radius: 8px; background: var(--panel); }
  .ticket img { width: 100%; height: 100%; }
  .ticket > div { display: grid; align-content: center; justify-items: start; gap: 9px; padding: 18px 20px; border-left: 2px dashed var(--edge); }
  .stopped img { filter: grayscale(1) brightness(0.6); }
  code { max-width: 100%; padding: 8px 10px; border-radius: 4px; background: var(--soft); font-size: 15px; overflow-wrap: anywhere; }
  .once { display: flex; flex-wrap: wrap; gap: 4px 14px; font-size: 15px; }
  .once span { color: var(--mut); }
  .row { display: flex; flex-wrap: wrap; gap: 10px; }
  .shares { width: 100%; margin-bottom: 18px; }
  .shares li { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 2px 14px; padding: 11px 0; border-bottom: 1px solid var(--line); }
  .shares span { display: flex; align-items: center; gap: 6px; color: var(--mut); font-size: 15px; }
  .shares .ok { color: var(--ok); }
  @media (max-width: 640px) {
    .ticket { grid-template-columns: minmax(0, 1fr); }
    .ticket img { height: 150px; }
    .ticket > div { border-top: 2px dashed var(--edge); border-left: 0; }
    .always { align-items: flex-start; }
    .inner button { min-height: 44px; }
  }
</style>
