<script lang="ts">
  import Button from "../../../src/ui/Button.svelte";
  import CharacterCard from "../../../src/ui/CharacterCard.svelte";
  import Dialog from "../../../src/ui/Dialog.svelte";
  import Icon from "../../../src/ui/Icon.svelte";
  import Notice from "../../../src/ui/Notice.svelte";
  import Switch from "../../../src/ui/Switch.svelte";
  import { toast } from "../../../src/ui/toasts.svelte.ts";
  import { faces, lantern } from "./data";

  const cast = [faces.wren, faces.ivo, faces.ottoline, faces.tam];
  let step = $state<"closed" | "told" | "open">("closed");
  let reporting = $state(false);
  let agreed = $state(false);
</script>

<div class={["page", step]}>
  {#if step === "open"}
    <h1>{lantern.title}</h1>
    <img class="cover" src={lantern.src} alt="" />
    <p class="line">{lantern.line}</p>
    <p class="fine"><Icon name="done" size={18} />Saved with your stories. The link no longer works, and the server has deleted its copy.</p>
    <ul class="cast">{#each cast as one (one.name)}<li><CharacterCard name={one.name} line={one.line} src={one.src} accent={one.accent} /></li>{/each}</ul>
    <div class="row"><Button look="main" href="#list">Open it</Button><Button icon="banner" onclick={() => (reporting = true)}>Report</Button></div>
    <p class="mut">The first time you play it, you are asked which AI may read it.</p>
  {:else}
    <div class="parcel">
      <div class="arch" aria-hidden="true"><Icon name={step === "closed" ? "lock" : "unlock"} size={44} /></div>
      {#if step === "closed"}
        <h1>Someone shared something with you</h1>
        <p>Opening it uses up the link. What is inside becomes yours, and only you can open it from then on.</p>
        <p class="mut">A link cannot prove who made it. Ask the person who sent it to you.</p>
        <div class="row"><Button look="main" onclick={() => (step = "told")}>Open it</Button><Button href="#list">Not now</Button></div>
      {:else}
        <h1>Before you look</h1>
        <ul class="told">
          <li><Icon name="stories" />A story with 4 characters and 212 messages</li>
          <li><Icon name="warning" />Some of it is sexual</li>
          <li><Icon name="people" />Everyone in it is said to be 23 or older</li>
        </ul>
        <p class="mut">This is what the sender says about it. Nobody has checked it.</p>
        <div class="row"><Button look="main" onclick={() => (step = "open")}>Show it</Button><Button onclick={() => { step = "closed"; toast("Thrown away"); }}>Throw it away</Button></div>
      {/if}
    </div>
  {/if}
</div>

<Dialog bind:open={reporting} title="Report this copy">
  <p>Whoever runs this server will be able to read this one copy, all of it. They keep it until they have decided, and backups may hold it a little longer.</p>
  <p class="gap">Your name is not shown to them. The sender can probably guess who it was.</p>
  <Switch look="box" label="Send them the copy" bind:checked={agreed} />
  <div class="gap"><Notice>You can report it for 90 days.</Notice></div>
  {#snippet actions()}<Button onclick={() => (reporting = false)}>Cancel</Button><Button look="main" disabled={!agreed} onclick={() => { reporting = false; toast("Reported. Thank you."); }}>Report</Button>{/snippet}
</Dialog>

<style>
  .page { max-width: 720px; }
  .parcel { display: grid; justify-items: center; gap: 14px; max-width: 480px; margin: 5vh auto 0; text-align: center; }
  .arch { display: grid; place-items: center; width: 150px; height: 180px; border: 4px solid var(--brass); border-radius: 100px 100px 5px 5px; background: var(--wine); color: var(--lamplight); }
  h1 { font-size: 36px; }
  .mut { color: var(--mut); font-size: 15px; }
  .row { display: flex; flex-wrap: wrap; justify-content: inherit; gap: 10px; margin-top: 6px; }
  .parcel .row { justify-content: center; }
  .told { display: grid; gap: 10px; width: 100%; text-align: left; }
  .told li { display: flex; align-items: center; gap: 12px; padding: 12px 14px; border-radius: var(--r); background: var(--panel); font-weight: 600; }
  .told :global(svg) { flex: none; color: var(--mut); }
  .open { display: grid; gap: 14px; }
  .cover { width: 100%; height: 260px; border-radius: 6px; }
  .line { font-size: 17px; }
  .fine { display: flex; gap: 9px; color: var(--ok); }
  .fine :global(svg) { flex: none; margin-top: 3px; }
  .cast { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px; }
  .gap { margin: 12px 0; }
  @media (max-width: 640px) { .cast { grid-template-columns: repeat(2, minmax(0, 1fr)); } .cover { height: 190px; } }
</style>
