<script lang="ts" module>
  export type UsageValue = {
    always: boolean;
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
{#if !value.always && !value.linked && !value.words.length}
  <p>It comes in when somebody says its name, or when it fits the scene.</p>
{/if}

<style>
  div {
    margin-top: 8px;
  }
  p {
    margin-top: 8px;
    color: var(--mut);
    font-size: 14px;
  }
</style>
