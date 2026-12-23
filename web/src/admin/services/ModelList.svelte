<script lang="ts">
  import { aboutModel } from "../../app/ai/about";
  import Button from "../../ui/Button.svelte";
  import SearchField from "../../ui/SearchField.svelte";
  import Switch from "../../ui/Switch.svelte";
  import Rows from "../Rows.svelte";
  import type { Found } from "./kinds";

  type Props = {
    /** What can still be offered. */
    models: readonly Found[];
    /** The names of those that are ticked, also of those that the search leaves out. */
    ticked: readonly string[];
    /** Each of these needs settings of its own, so there is nothing to tick. */
    single: boolean;
    ontick: (ticked: string[]) => void;
    onchoose: (model: Found) => void;
  };

  /** OpenRouter has hundreds. */
  const SHOWN = 40;

  let { models, ticked, single, ontick, onchoose }: Props = $props();
  let search = $state("");

  const matching = $derived.by(() => {
    const words = search.trim().toLowerCase().split(/\s+/);
    return models
      .filter((one) => words.every((w) => `${one.name} ${one.model}`.toLowerCase().includes(w)))
      .map((one) => ({ id: one.model, ...one }));
  });
  const tick = (id: string) =>
    ontick(ticked.includes(id) ? ticked.filter((one) => one !== id) : [...ticked, id]);
</script>

<SearchField label="Search models" bind:value={search} />
<Rows label="Models" items={matching.slice(0, SHOWN)}>
  {#snippet row(one)}
    <div class="model">
      {#if single || one.reads_scans}
        <!-- One that only copies text would write no story, so it takes more than a tick. -->
        <p class={{ indented: !single }}>{one.name}<small>{aboutModel(one)}</small></p>
      {:else}
        <Switch
          look="box"
          label={one.name}
          hint={aboutModel(one) || undefined}
          checked={ticked.includes(one.id)}
          onchange={() => tick(one.id)}
        />
      {/if}
    </div>
    <Button small aria-label="Choose {one.name}" onclick={() => onchoose(one)}>Choose</Button>
  {/snippet}
</Rows>
{#if !matching.length}
  <p>{models.length ? "No other model fits that." : "It has no other models."}</p>
{:else if matching.length > SHOWN}
  <p>And {matching.length - SHOWN} more. Search to find them.</p>
{/if}

<style>
  .model {
    flex: 1;
    min-width: 0;
  }
  .indented {
    padding: 9px 0 9px 32px;
  }
  small {
    display: block;
    color: var(--mut);
    font-size: 14px;
    line-height: 1.4;
  }
</style>
