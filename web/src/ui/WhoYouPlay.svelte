<script lang="ts" module>
  /** What one of the person's own characters does while they play another. */
  export type Meanwhile = "by" | "ai" | "gone";
</script>

<script lang="ts">
  import type { Snippet } from "svelte";
  import Dialog from "./Dialog.svelte";
  import Portrait from "./Portrait.svelte";
  import Segments from "./Segments.svelte";
  import type { Accent } from "./theme";

  type Own = { id: string; name: string; line?: string; src?: string; accent?: Accent; meanwhile: Meanwhile; model?: string; /** Not where the person’s scene is. */ elsewhere?: boolean };
  type Props = {
    open: boolean;
    people: readonly Own[];
    playing: string;
    onplay: (id: string) => void;
    onmeanwhile: (id: string, meanwhile: Meanwhile) => void;
    /** Below the list, such as a button to bring in one more. */
    children?: Snippet;
  };

  let { open = $bindable(), people, playing, onplay, onmeanwhile, children }: Props = $props();
  const ways = [
    { value: "by", label: "Stands by" },
    { value: "ai", label: "An AI plays" },
    { value: "gone", label: "Leaves" },
  ] as const;
  const about = (one: Own) =>
    ({
      by: one.elsewhere ? "Stays there and says nothing." : "Is there, sees everything and says nothing.",
      ai: `${one.model ?? "An AI"} speaks for them until you take over.`,
      gone: "Does not see what happens meanwhile.",
    })[one.meanwhile];
</script>

<Dialog bind:open title="Who you play">
  <p class="mut">Tap one to play them. For the others, choose what they do meanwhile. No AI ever speaks for the one you play.</p>
  <ul>
    {#each people as one (one.id)}
      <li class={{ now: one.id === playing }}>
        <button type="button" aria-current={one.id === playing || undefined} onclick={() => { onplay(one.id); open = false; }}>
          <Portrait name={one.name} src={one.src} accent={one.accent} />
          <span><b>{one.name}</b><small>{one.id === playing ? "You are playing them" : one.line}</small></span>
        </button>
        {#if one.id !== playing}
          <div><Segments label="What {one.name} does meanwhile" options={ways} value={one.meanwhile} onchange={(meanwhile) => onmeanwhile(one.id, meanwhile)} /><p class="mut">{about(one)}</p></div>
        {/if}
      </li>
    {/each}
  </ul>
  {@render children?.()}
</Dialog>

<style>
  ul {
    display: grid;
    gap: 10px;
    margin: 16px 0;
  }
  li {
    padding: 10px;
    border: 1.5px solid transparent;
    border-radius: var(--r);
    background: color-mix(in srgb, var(--panel) 72%, #0000);
    box-shadow: var(--low);
  }
  .now {
    border-color: var(--acc);
    background: var(--panel);
  }
  button {
    display: flex;
    align-items: center;
    gap: 14px;
    width: 100%;
    text-align: left;
  }
  span {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  b {
    font: 700 21px/1.2 var(--head);
  }
  button:hover b {
    text-decoration: underline 1px;
    text-underline-offset: 3px;
  }
  small {
    display: block;
  }
  small,
  .mut {
    color: var(--mut);
    font-size: 14px;
  }
  div {
    margin-top: 10px;
  }
  div .mut {
    margin-top: 6px;
  }
</style>
