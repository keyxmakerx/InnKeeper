<script lang="ts">
  import Button from "./Button.svelte";
  import Dialog from "./Dialog.svelte";
  import Icon from "./Icon.svelte";
  import type { Seen } from "./library";
  import Switch from "./Switch.svelte";
  import WordsField from "./WordsField.svelte";

  type Props = {
    seen: Seen;
    /** How many the choices leave, and how many they hide. */
    left: number;
    away: number;
    onchange: (seen: Seen) => void;
  };

  let { seen, left, away, onchange }: Props = $props();
  let open = $state(false);
  const shows = $derived(["SFW", seen.nsfw && "NSFW", seen.edge && "Edge"].filter(Boolean).join(", "));
</script>

<!-- What someone comes across in the library, and a way to choose it. -->
<button type="button" aria-haspopup="dialog" onclick={() => (open = true)}>
  <Icon name="show" size={17} /><span>You see <b>{shows}</b>{#if away}. {away.toLocaleString()} hidden{/if}</span>
</button>

<Dialog bind:open title="What you want to see">
  <p>Kept with your private things. The server is not told, but it can see which pictures and items your browser loads.</p>
  <div class="levels">
    <Switch label="SFW" hint="Always shown." checked disabled />
    <Switch label="NSFW" hint="Sexual content. Everyone in it is an adult." bind:checked={() => seen.nsfw, (nsfw) => onchange({ ...seen, nsfw })} />
    <Switch label="Edge" hint="What most NSFW readers would not want to come across. Its themes are always named first." bind:checked={() => seen.edge, (edge) => onchange({ ...seen, edge })} />
  </div>
  <WordsField label="Hide these themes everywhere" placeholder="Add a theme" words={seen.hidden} hint="Also hides anything with the word as a tag." onchange={(hidden) => onchange({ ...seen, hidden })} />
  {#snippet actions()}<Button look="main" onclick={() => (open = false)}>Show {left.toLocaleString()} {left === 1 ? "thing" : "things"}</Button>{/snippet}
</Dialog>

<style>
  button {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 44px;
    color: var(--mut);
    font-size: 14px;
    text-align: left;
  }
  button:hover span {
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  b {
    color: var(--ink);
  }
  p {
    color: var(--mut);
    font-size: 15px;
  }
  .levels {
    display: grid;
    gap: 14px;
    margin: 18px 0;
  }
</style>
