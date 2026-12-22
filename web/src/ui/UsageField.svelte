<script lang="ts" module>
  export type UsageValue = {
    always: boolean;
    /** When a small extra AI request says that it fits. */
    fits: boolean;
    /** When something that goes with it comes in. */
    linked: boolean;
    words: string[];
  };
</script>

<script lang="ts">
  import Switch from "./Switch.svelte";
  import WordsField from "./WordsField.svelte";

  type Props = {
    value: UsageValue;
    onchange: (value: UsageValue) => void;
  };

  let { value, onchange }: Props = $props();
  const set = (part: Partial<UsageValue>) => onchange({ ...value, ...part });
</script>

<!-- What brings it into the story. Any one of these is enough. -->
<Switch look="box" label="Always" bind:checked={() => value.always, (always) => set({ always })} />
<Switch
  look="box"
  label="When it fits the scene"
  hint="Asks the AI with a small extra request."
  bind:checked={() => value.fits, (fits) => set({ fits })}
/>
<Switch
  look="box"
  label="Along with what it goes with"
  bind:checked={() => value.linked, (linked) => set({ linked })}
/>
<div>
  <WordsField
    label="When someone says"
    hint=""
    bind:words={() => value.words, (words) => set({ words })}
  />
</div>
{#if !value.always && !value.fits && !value.linked && !value.words.length}
  <p>Nothing brings it in yet, so the AI never reads it.</p>
{/if}

<style>
  div {
    margin-top: 8px;
  }
  p {
    margin-top: 8px;
    color: var(--gold);
    font-size: 14px;
    font-weight: 600;
  }
</style>
