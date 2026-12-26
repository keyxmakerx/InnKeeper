<script lang="ts">
  import Icon from "./Icon.svelte";
  import IconButton from "./IconButton.svelte";
  import Portrait from "./Portrait.svelte";
  import type { Accent } from "./theme";

  type Props = {
    /** Such as "the harbour". */
    place: string;
    /** Everyone who is on stage, and whether they come along. */
    people: readonly { id: string; name: string; src?: string; accent?: Accent; comes: boolean }[];
    onchange: (id: string, comes: boolean) => void;
    /** Stay here after all. The words in the message box are the person's to change. */
    onstay: () => void;
  };

  let { place, people, onchange, onstay }: Props = $props();
  const names = $derived(people.filter((one) => one.comes).map((one) => one.name));
  const everyone = $derived(names.length > 1 && names.length === people.length);
  const list = $derived(everyone ? "everyone" : names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0]);
</script>

<!-- Over the message box: sending what is in it moves the scene. -->
<div class="going">
  <Icon name="door" size={19} />
  <p role="status"><b>Going to {place}</b> {list ? `with ${list}` : "alone"}{#if names.length < people.length}<span>Whoever stays won’t read this.</span>{/if}</p>
  <div class="who" role="group" aria-label="Who comes along">
    {#each people as { id, name, src, accent, comes } (id)}
      <button type="button" aria-pressed={comes} aria-label="{name} comes along" title={comes ? `${name} comes along` : `${name} stays`} onclick={() => onchange(id, !comes)}>
        <Portrait {name} {src} {accent} size="tiny" />
        <span class="tick"><Icon name={comes ? "done" : "close"} size={11} /></span>
      </button>
    {/each}
  </div>
  <div class="stay"><IconButton icon="close" label="Stay here" onclick={onstay} /></div>
</div>

<style>
  .going {
    position: relative;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px 10px;
    margin-bottom: 7px;
    padding: 3px 52px 3px 13px;
    border-radius: var(--r);
    background: var(--mark);
    color: var(--onmark);
    font-size: 15px;
    line-height: 1.35;
    animation: come 0.3s ease;
  }
  @keyframes come {
    from {
      opacity: 0;
      translate: 0 10px;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .going {
      animation: none;
    }
  }
  .going > :global(svg) {
    flex: none;
  }
  p {
    flex: 1 1 150px;
  }
  p span {
    display: block;
    font-size: 14px;
  }
  .who {
    display: flex;
    flex-wrap: wrap;
  }
  /* In its corner, so that it never wraps onto a line of its own. */
  .stay {
    position: absolute;
    top: 3px;
    right: 4px;
  }
  button {
    position: relative;
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
  }
  .tick {
    position: absolute;
    right: 3px;
    bottom: 3px;
    display: grid;
    place-items: center;
    width: 17px;
    height: 17px;
    border-radius: var(--r-round);
    background: var(--onmark);
    color: var(--mark);
  }
  button[aria-pressed="false"] :global(.arch) {
    filter: grayscale(1) brightness(0.8);
  }
</style>
