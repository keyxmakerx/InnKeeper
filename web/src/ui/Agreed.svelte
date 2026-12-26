<script lang="ts">
  import type { Speaker } from "./cast";
  import Icon from "./Icon.svelte";
  import Portrait from "./Portrait.svelte";
  import Switch from "./Switch.svelte";
  import WishLine from "./WishLine.svelte";

  type Props = {
    /** What was agreed, never empty. It goes along into the story as it stands here. */
    lines: readonly string[];
    onchange: (line: string, index: number) => void;
    /** Takes one out. Leave out where it stays in any case. */
    onremove?: (index: number) => void;
    /** Only these lines go along, and no AI reads the talk before them any more. */
    alone?: boolean;
    /** Who hears it: "narrator", "everyone", the id of one of the people, or "outside" for nobody else. */
    reader: string;
    /** Who is in the scene and written by an AI. */
    people: readonly Speaker[];
    /** The story has a narrator. */
    narrator?: boolean;
    /** It holds from now on, and not only for what comes next. */
    lasts: boolean;
  };

  let { lines, onchange, onremove, alone = false, reader = $bindable(), people, narrator = true, lasts = $bindable() }: Props = $props();
  const id = $props.id();
  /** Who is picked may stand past the edge, where nobody would see them. */
  function seen(row: HTMLElement) {
    // Has no width yet in a window that is about to open.
    const watcher = new ResizeObserver(() => {
      const at = row.querySelector<HTMLElement>("label:has(:checked)");
      if (at) row.scrollLeft = at.offsetLeft + at.offsetWidth / 2 - row.clientWidth / 2;
    });
    watcher.observe(row);
    return () => watcher.disconnect();
  }
  const one = $derived(people.find((who) => who.id === reader));
  const says = $derived(
    reader === "outside"
      ? "Nobody in the story hears it."
      : reader === "everyone"
      ? `${narrator ? "The narrator and everybody" : "Everybody"} in the scene hears it.`
      : `Only ${one?.name ?? "the narrator"} hears it.`,
  );
</script>

{#snippet tick()}<span class="tick"><Icon name="done" size={13} /></span>{/snippet}

<!-- Beside the story: what goes along once one goes on, and who hears it. -->
<section aria-labelledby="{id}-title">
  <div class="title" id="{id}-title">Goes along into the story</div>
  {#each lines as line, index (index)}
    <WishLine
      {line}
      label={lines.length > 1 ? `What goes along, ${index + 1} of ${lines.length}` : "What goes along"}
      max={400}
      onchange={(to) => onchange(to, index)}
      onremove={onremove && (() => onremove(index))}
    />
  {/each}
  <fieldset aria-describedby="{id}-says" {@attach seen}>
    <legend>Who hears it</legend>
    {#if narrator}
      <label>
        <input type="radio" name={id} value="narrator" bind:group={reader} />
        <span class="pic"><Icon name="quill" size={22} />{@render tick()}</span><span class="name">Narrator</span>
      </label>
    {/if}
    <label>
      <input type="radio" name={id} value="everyone" bind:group={reader} />
      <span class="pic"><Icon name="people" size={22} />{@render tick()}</span><span class="name">Everyone</span>
    </label>
    {#each people as who (who.id)}
      <label>
        <input type="radio" name={id} value={who.id} bind:group={reader} />
        <span class="pic"><Portrait name={who.name} src={who.src} accent={who.accent} size="small" />{@render tick()}</span><span class="name">{who.name}</span>
      </label>
    {/each}
    <label>
      <input type="radio" name={id} value="outside" bind:group={reader} />
      <span class="pic"><Icon name="hide" size={22} />{@render tick()}</span><span class="name">Nobody else</span>
    </label>
  </fieldset>
  <p id="{id}-says" role="status">{says} <span>{alone ? "Once you go on, no AI reads the rest of this talk." : "This goes for the whole talk, the AI’s answers too."}</span></p>
  <div class="lasts"><Switch label="Keep to this from now on" bind:checked={lasts} /></div>
</section>

<style>
  section {
    min-width: 0;
    padding: 9px 13px 2px;
    border-radius: var(--r-big);
    outline: 1px solid var(--edge);
    outline-offset: -1px;
    background: var(--panel);
  }
  .title,
  legend {
    padding: 0;
    color: var(--mut);
    font: 500 13px/1.3 var(--ui);
  }
  /* More than fit go on past the edge, where a cut face says so. */
  fieldset {
    position: relative;
    display: grid;
    grid-auto-columns: minmax(64px, 1fr);
    grid-auto-flow: column;
    min-width: 0;
    margin: 0 -13px;
    padding: 7px 9px 2px;
    overflow-x: auto;
    border: 0;
    scrollbar-width: none;
  }
  label {
    position: relative;
    display: grid;
    align-content: start;
    justify-items: center;
    gap: 5px;
    min-width: 0;
    color: var(--mut);
    cursor: pointer;
  }
  input {
    position: absolute;
    inset: 0;
    z-index: 1;
    width: 100%;
    height: 100%;
    margin: 0;
    opacity: 0;
    cursor: pointer;
  }
  legend {
    margin-left: 4px;
  }
  .pic {
    position: relative;
    display: grid;
    place-items: center;
    min-width: 40px;
    height: 44px;
    border-radius: min(var(--r-face), 11px);
    background: var(--soft);
  }
  .pic > :global(.face) {
    opacity: 0.7;
    transition: opacity var(--quick);
  }
  .name {
    max-width: 100%;
    font: 600 13px/1.2 var(--ui);
    overflow-wrap: anywhere;
    text-align: center;
  }
  label:hover,
  label:has(:checked) {
    color: var(--ink);
  }
  label:is(:hover, :has(:checked)) .pic > :global(.face) {
    opacity: 1;
  }
  .tick {
    position: absolute;
    right: -7px;
    bottom: -6px;
    display: none;
    place-items: center;
    width: 20px;
    height: 20px;
    border-radius: var(--r-round);
    background: var(--fill);
    color: var(--onfill);
  }
  :checked + .pic .tick {
    display: grid;
  }
  :checked + .pic {
    outline: 3px solid var(--acc);
    outline-offset: 2px;
  }
  label:has(:focus-visible) .name {
    outline: 2px solid var(--acc);
    outline-offset: 1px;
  }
  p {
    padding: 4px 0 6px;
    color: var(--mut);
    font-size: 13.5px;
    text-align: center;
  }
  .lasts {
    border-top: 1px solid var(--line);
  }
  @media (forced-colors: active) {
    :checked + .pic {
      outline-color: Highlight;
    }
  }
</style>
