<script lang="ts">
  import Button from "./Button.svelte";
  import Select from "./Select.svelte";
  import type { Inherited, SettingRow, SettingValue } from "./settings";
  import Slider from "./Slider.svelte";
  import WordsField from "./WordsField.svelte";

  type Props = {
    rows: readonly SettingRow[];
    /** Only what is set here. Anything missing is inherited. */
    values: Record<string, SettingValue>;
    inherited: Record<string, Inherited>;
    onchange?: (values: Record<string, SettingValue>) => void;
  };

  let { rows, values = $bindable(), inherited, onchange }: Props = $props();

  function set(id: string, value: SettingValue | undefined) {
    const next = { ...values };
    if (value === undefined) delete next[id];
    else next[id] = value;
    values = next;
    onchange?.(next);
  }

  const current = (id: string) => values[id] ?? inherited[id]?.value;
  const asNumber = (value: SettingValue | undefined, or: number) =>
    typeof value === "number" ? value : or;
  const asWords = (value: SettingValue | undefined) => (Array.isArray(value) ? value : []);
</script>

<div class="settings">
  {#each rows as row (row.id)}
    <div class={{ unused: row.unused }}>
      {#if row.type === "number"}
        <Slider
          label={row.label}
          hint={row.unused ?? row.help}
          min={row.min}
          max={row.max}
          step={row.step}
          format={row.format}
          disabled={!!row.unused}
          bind:value={
            () => asNumber(current(row.id), row.min), (value) => set(row.id, value)
          }
        />
      {:else if row.type === "choice"}
        <Select
          label={row.label}
          hint={row.unused ?? row.help}
          options={row.options}
          disabled={!!row.unused}
          bind:value={
            () => String(current(row.id) ?? ""), (value) => set(row.id, value)
          }
        />
      {:else}
        <WordsField
          label={row.label}
          hint={row.unused ?? row.help}
          disabled={!!row.unused}
          bind:words={() => asWords(current(row.id)), (words) => set(row.id, words)}
        />
      {/if}
      {#if row.id in values}
        <p class="from">
          Set here.
          {#if inherited[row.id]}
            <Button
              small
              aria-label="Use {inherited[row.id]!.from}: {row.label}"
              onclick={() => set(row.id, undefined)}>Use {inherited[row.id]!.from}</Button
            >
          {/if}
        </p>
      {:else if inherited[row.id] && !row.unused}
        <p class="from">From {inherited[row.id]!.from}.</p>
      {/if}
    </div>
  {/each}
</div>

<style>
  .settings {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 22px;
  }
  .from {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
    margin-top: 4px;
    color: var(--mut);
    font-size: 14px;
  }
  .unused {
    padding-left: 12px;
    border-left: 3px solid var(--line);
    border-image: linear-gradient(#0000, var(--line) 16% 84%, #0000) 1;
  }
</style>
