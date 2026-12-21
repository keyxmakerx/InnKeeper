<script lang="ts" generics="Value extends string">
  type Props = {
    /** What is being chosen. Read aloud, not shown. */
    label: string;
    options: readonly { value: Value; label: string }[];
    value: Value;
    onchange?: (value: Value) => void;
  };

  let { label, options, value = $bindable(), onchange }: Props = $props();
  const name = $props.id();
</script>

<!-- Radio buttons underneath, so the arrow keys work as people expect. -->
<fieldset>
  <legend class="unseen">{label}</legend>
  {#each options as option (option.value)}
    <label>
      <input
        type="radio"
        {name}
        value={option.value}
        bind:group={value}
        onchange={() => onchange?.(option.value)}
      />
      <span>{option.label}</span>
    </label>
  {/each}
</fieldset>

<style>
  fieldset {
    position: relative;
    display: inline-flex;
    min-width: 0;
    max-width: 100%;
    overflow-x: auto; /* many choices scroll sideways on a phone */
    scrollbar-width: none;
    border: 1.5px solid var(--edge);
    border-radius: var(--r);
  }
  label {
    position: relative;
    display: flex;
    flex: 1 0 auto;
    cursor: pointer;
  }
  label + label {
    border-left: 1.5px solid var(--line);
  }
  span {
    display: grid;
    flex: 1;
    place-items: center;
    min-height: 41px;
    padding: 4px 14px;
    font-size: 15px;
    font-weight: 600;
    line-height: 1.2;
    text-align: center;
  }
  /* Invisible but in place, so that touch and screen readers find it there. */
  input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    margin: 0;
    opacity: 0;
    cursor: pointer;
  }
  label:hover span {
    background: var(--soft);
  }
  label :checked + span {
    background: var(--ink);
    color: var(--bg);
  }
  :focus-visible + span {
    outline: 2px solid var(--acc);
    outline-offset: -4px;
  }
  @media (forced-colors: active) {
    :checked + span {
      background: Highlight;
      color: HighlightText;
      forced-color-adjust: none;
    }
  }
</style>
