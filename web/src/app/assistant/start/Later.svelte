<script lang="ts">
  import { untrack } from "svelte";
  import Button from "../../../ui/Button.svelte";
  import Icon from "../../../ui/Icon.svelte";
  import { unfold } from "../../../ui/motion";
  import type { NewStory } from "./story";
  import Texts from "./Texts.svelte";

  type Props = { events: NewStory["events"]; onchange: (event: string, text: string) => void; onevents: (isOut: boolean) => void; onlook: () => void };
  let { events, onchange, onevents, onlook }: Props = $props();
  let looked = $state(false);
  let changing = $state(false);
  // Also for what is written while it is open.
  $effect(() => {
    if (looked && !events.isOut && events.list.length) untrack(onlook);
  });
  const parts = $derived(events.list.map(({ id, when, text, source }) => ({ id, name: when, text, ...(source === undefined ? {} : { source }) })));
</script>

<!-- Covered, because knowing it spoils it. The same cloth as over what one's persona did not see. -->
<div class="later">
  <div class="cloth">
    <Icon name="hourglass" size={22} />
    {#if events.isOut}
      <p><b>Nothing happens by itself</b><span>You left it out.</span></p>
      <Button small onclick={() => onevents(false)}>Put it back</Button>
    {:else}
      <p><b>Something happens after a while</b><span>{looked ? "Now you know. It comes by itself." : "By itself. Covered, so it stays a surprise."}</span></p>
      <Button small aria-expanded={looked} onclick={() => (looked = !looked)}>{looked ? "Cover it" : "Look"}</Button>
    {/if}
  </div>
  {#if looked && !events.isOut}
    <div class="in" transition:unfold>
      <Texts {parts} {changing} {onchange} />
      <div class="ways">
        <Button small icon={changing ? "done" : "edit"} onclick={() => (changing = !changing)}>{changing ? "Done" : "Change"}</Button>
        <Button small onclick={() => onevents(true)}>Leave it out</Button>
      </div>
    </div>
  {/if}
</div>

<style>
  .later {
    overflow: hidden;
    border-radius: var(--r);
    background: var(--panel);
  }
  .cloth {
    --knob: var(--knob-raised);
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 9px 12px;
    background: repeating-linear-gradient(90deg, var(--soft) 0 22px, color-mix(in srgb, var(--soft) 88%, var(--ink)) 34px, var(--soft) 46px);
  }
  .cloth > :global(svg) {
    flex: none;
  }
  p {
    flex: 1;
    font-size: 13.5px;
    line-height: 1.3;
  }
  b {
    display: block;
    font: 700 16.5px/1.25 var(--head);
  }
  .in {
    display: grid;
    gap: 12px;
    padding: 12px 14px;
  }
  .ways {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
</style>
