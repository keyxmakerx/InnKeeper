<script lang="ts">
  import { aboutModel } from "../../app/ai/about";
  import { NAME } from "../../app/assistant/name";
  import Notice from "../../ui/Notice.svelte";
  import Switch from "../../ui/Switch.svelte";
  import ExplicitBox from "./ExplicitBox.svelte";
  import type { Found } from "./kinds";
  import { type ForAll, type Refusal, unsaid } from "./offer";

  type Props = {
    models: readonly Found[];
    /** The name of the service. */
    service: string;
    all: ForAll;
    /** How many went in before `refused` was known. */
    done: number;
    refused: readonly Refusal[];
  };

  let { models, service, all = $bindable(), done, refused }: Props = $props();
  const unknown = $derived(models.filter(unsaid).length);
  const why = $derived(new Map(refused.map((one) => [one.model.model, one.why])));
</script>

{#if refused.length}
  <Notice look="problem" title="{refused.length === 1 ? 'One was' : `${refused.length} were`} not taken">
    {done ? `The other ${done === 1 ? "one is" : `${done} are`} offered now. ` : ""}What was wrong
    stands below. Go back to take the tick away.
  </Notice>
{:else}
  <p>
    Names, sizes and what each is for come from {service}. You can change all of it for each model
    afterwards.
  </p>
{/if}
<ul aria-label="Ticked models">
  {#each models as one (one.model)}
    <li>
      {one.name}<small>{aboutModel({ id: one.model, ...one })}</small>
      {#if why.has(one.model)}<small class="why">{why.get(one.model)}</small>{/if}
    </li>
  {/each}
</ul>
<div>
  <ExplicitBox bind:checked={all.explicit} />
  {#if unknown > 0}
    <Switch
      look="box"
      label="They can use tools"
      hint="{NAME}, the assistant, needs this to find and open things. {service} does not say it for {unknown ===
      models.length
        ? 'these'
        : `${unknown} of these, and this counts only there`}."
      bind:checked={all.tools}
    />
  {/if}
  <Switch look="box" label="People can use them now" bind:checked={all.enabled} />
</div>

<style>
  ul {
    max-height: 260px;
    overflow: auto;
  }
  li {
    padding: 8px 0;
    border-top: 1px solid var(--line);
    border-image: var(--rule) 1;
    overflow-wrap: anywhere;
  }
  li:last-child {
    border-bottom: 1px solid var(--line);
  }
  small {
    display: block;
    color: var(--mut);
    font-size: 14px;
    line-height: 1.4;
  }
  .why {
    color: var(--bad);
  }
</style>
