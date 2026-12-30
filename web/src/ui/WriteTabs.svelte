<script lang="ts">
  import Dot from "./Dot.svelte";
  import IconButton from "./IconButton.svelte";
  import WhereToWrite from "./WhereToWrite.svelte";

  type Props = {
    /** Beside the story, and not in it. */
    beside: boolean;
    /** Who the person plays. */
    playing?: string;
    /** Something new was said beside the story, in words. Shown as a soft dot. */
    dot?: string;
    /** Leave out where nothing is suggested, so that nothing explains it. */
    suggests?: boolean;
    onchange: (beside: boolean) => void;
  };

  let { beside, playing, dot, suggests = false, onchange }: Props = $props();
  const play = $derived(playing ? `Play as ${playing}` : "Play");
  let asked = $state(false);
</script>

<!-- Above the box one writes in: into the story, or beside it. -->
<div class="tabs" role="group" aria-label="Where you write">
  <button type="button" aria-pressed={!beside} onclick={() => beside && onchange(false)}><span class="name">{play}</span></button>
  <button type="button" aria-pressed={beside} onclick={() => !beside && onchange(true)}>
    Talk about the story{#if dot && !beside}<span class="unseen">. {dot}</span><Dot />{/if}
  </button>
  <div class="ask"><IconButton icon="info" label="Where do I write what?" aria-haspopup="dialog" onclick={() => (asked = true)} /></div>
</div>
<WhereToWrite bind:open={asked} {play} {suggests} />

<style>
  .tabs {
    container-type: inline-size;
    display: flex;
    min-width: 0;
    padding-left: 6px;
  }
  .tabs > button {
    --dot-top: 7px;
    --dot-right: 1px;
    position: relative;
    min-width: 0;
    min-height: 44px;
    padding: 0 10px;
    color: var(--mut);
    font: 600 var(--label-size) / 1.15 var(--knob-font);
    white-space: nowrap;
  }
  .tabs > button:first-child {
    flex: 0 1 auto;
  }
  /* Only the name gets shorter: its beginning is enough. */
  .tabs > button:nth-child(2) {
    flex: none;
  }
  @container (max-width: 370px) {
    .tabs > button {
      padding: 0 7px;
    }
  }
  .name {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .tabs > button:hover,
  .tabs > [aria-pressed="true"] {
    color: var(--ink);
  }
  .tabs > [aria-pressed="true"]::after {
    content: "";
    position: absolute;
    inset: auto 0 0;
    height: 3px;
    background: var(--acc);
  }
  .tabs > button:focus-visible {
    outline-offset: -3px;
  }
  .ask {
    display: grid;
    align-items: center;
    margin-left: auto;
  }
</style>
