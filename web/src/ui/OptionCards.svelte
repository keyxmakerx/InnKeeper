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
    border-radius: var(--r);
    background: var(--soft);
    cursor: pointer;
  }
  label:hover {
    background: color-mix(in srgb, var(--soft) 90%, var(--ink));
  }
  label:active {
    background: color-mix(in srgb, var(--soft) 82%, var(--ink));
  }
  label:has(:checked) {
    box-shadow: inset 0 0 0 2px var(--pick);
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
    border-radius: var(--r-round);
    outline: 0;
    background: var(--field);
    cursor: pointer;
  }
  input:checked {
    border: 5.5px solid var(--pick);
    background: var(--onacc);
  }
  input {
    transition: border-width var(--quick) var(--ease), border-color var(--quick);
  }
  .name {
    font: 700 16px/1.3 var(--head);
    letter-spacing: var(--tight);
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
