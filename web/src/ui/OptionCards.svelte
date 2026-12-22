<script lang="ts" generics="Value extends string">
  type Props = {
    /** What is being chosen. Read aloud, not shown. */
    label: string;
    options: readonly { value: Value; label: string; about: string }[];
    /** Nothing is ticked while it is undefined. */
    value: Value | undefined;
    onchange?: (value: Value) => void;
  };

  let { label, options, value = $bindable(), onchange }: Props = $props();
  const id = $props.id();
</script>

<!-- One of a few, where each needs a sentence. Without one, use Segments. -->
<fieldset>
  <legend class="unseen">{label}</legend>
  {#each options as option, index (option.value)}
    <label>
      <input
        type="radio"
        name={id}
        value={option.value}
        aria-labelledby="{id}-{index}"
        aria-describedby="{id}-{index}-about"
        bind:group={value}
        onchange={() => onchange?.(option.value)}
      />
      <span class="name" id="{id}-{index}">{option.label}</span>
      <span class="about" id="{id}-{index}-about">{option.about}</span>
    </label>
  {/each}
</fieldset>

<style>
  fieldset {
    position: relative;
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
    gap: 8px;
    min-width: 0;
  }
  label {
    display: grid;
    grid-template-columns: 18px minmax(0, 1fr);
    align-content: start;
    gap: 2px 12px;
    padding: 14px 16px 15px;
    border-radius: 14px;
    background: color-mix(in srgb, var(--panel) 72%, #0000);
    box-shadow: var(--low);
    cursor: pointer;
  }
  label:hover {
    background: var(--soft);
  }
  label:has(:checked) {
    background: linear-gradient(100deg, color-mix(in srgb, var(--acc) 15%, var(--panel)), var(--panel) 70%);
    box-shadow: inset 0 0 0 1.5px var(--acc), var(--low);
  }
  label:has(:focus-visible) {
    outline: 2px solid var(--acc);
    outline-offset: 2px;
  }
  input {
    appearance: none;
    width: 18px;
    height: 18px;
    margin: 2px 0 0;
    border: 1.5px solid var(--edge);
    border-radius: 50%;
    outline: 0;
    background: var(--field);
    cursor: pointer;
  }
  input:checked {
    border: 5.5px solid var(--acc);
    background: var(--onacc);
  }
  input {
    transition: border-width var(--quick) var(--ease), border-color var(--quick);
  }
  .name {
    font-weight: 700;
    line-height: 1.35;
  }
  .about {
    grid-column: 2;
    color: var(--mut);
    font-size: 14px;
    line-height: 1.4;
  }
  @media (forced-colors: active) {
    input {
      appearance: auto;
    }
  }
</style>
