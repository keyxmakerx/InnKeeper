<script lang="ts" module>
  export type ModelChoice = {
    id: string;
    name: string;
    /** Who runs it and what it is good at. Shown while it is chosen. */
    about?: string;
  };
</script>

<script lang="ts">
  import Icon from "./Icon.svelte";

  type Props = {
    label?: string;
    models: readonly ModelChoice[];
    value?: string;
    onchange?: (id: string) => void;
  };

  let { label = "Speaks through", models, value = $bindable(), onchange }: Props = $props();
  const id = $props.id();
  const about = $derived(models.find((model) => model.id === value)?.about);
</script>

<!-- A few models as key tags. For many, use Select. -->
<fieldset aria-describedby={about ? `${id}-about` : undefined}>
  <legend class="unseen">{label}</legend>
  {#each models as model (model.id)}
    <label>
      <input
        type="radio"
        name={id}
        value={model.id}
        bind:group={value}
        onchange={() => onchange?.(model.id)}
      />
      <span class="tag"><span class="name">{model.name}</span><Icon name="done" size={14} /></span>
    </label>
  {/each}
</fieldset>
{#if about}<p id="{id}-about">{about}</p>{/if}

<style>
  fieldset {
    position: relative;
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    min-width: 0;
  }
  label {
    position: relative;
    display: inline-flex;
    align-items: center;
    max-width: 100%;
    min-height: 30px;
  }
  .tag {
    --hole: radial-gradient(circle at 13px 50%, #0000 1.7px, var(--mut) 2.2px 3.3px, #0000 3.8px);
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    min-height: 30px;
    padding: 0 10px 0 23px;
    background: var(--hole) var(--soft);
    clip-path: polygon(8px 0, 100% 0, 100% 100%, 8px 100%, 0 50%);
    font-size: 13px;
    font-weight: 600;
  }
  .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .tag > :global(svg) {
    display: none;
  }
  label:hover .tag {
    background-color: var(--line);
  }
  label :checked + .tag {
    --hole: radial-gradient(circle at 13px 50%, var(--onbrass) 2.5px, #0000 3px);
    background-color: var(--brass);
    color: var(--onbrass);
    font-weight: 700;
  }
  :checked + .tag > :global(svg) {
    display: block;
  }
  /* The tag is cut to shape, which would cut an outline too. */
  label:has(:focus-visible) {
    border-radius: min(var(--r), 8px);
    outline: 2px solid var(--acc);
    outline-offset: 2px;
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
  p {
    margin-top: 7px;
    color: var(--mut);
    font-size: 14px;
    line-height: 1.4;
  }
  @media (max-width: 640px) {
    label {
      min-height: 44px;
    }
    .tag {
      min-height: 34px;
      font-size: 14px;
    }
  }
</style>
