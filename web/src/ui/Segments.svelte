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
    /* What scrolls may be squeezed to nothing, as in a dialog that is too long for the screen. */
    min-height: 44px;
    overflow-x: auto; /* many choices scroll sideways on a phone */
    scrollbar-width: none;
    padding: 3px;
    border-radius: var(--r);
    background: var(--soft);
    anchor-scope: --chosen;
  }
  /* Glides from one choice to the next. */
  fieldset:has(:checked)::before {
    content: "";
    position: absolute;
    inset: anchor(top) anchor(right) anchor(bottom) anchor(left);
    border-radius: max(0px, var(--r) - 3px);
    background: var(--fill);
    position-anchor: --chosen;
    transition: inset 0.28s var(--ease);
  }
  label {
    position: relative;
    display: flex;
    flex: 1 0 auto;
    cursor: pointer;
  }
  label:has(:checked) {
    anchor-name: --chosen;
  }
  /* Between two that are not chosen, so that they read as two. */
  label + label::before {
    content: "";
    position: absolute;
    inset: 9px auto 9px 0;
    width: 1px;
    background: var(--edge);
    opacity: 0.55;
    transition: opacity 0.2s;
  }
  label:has(:checked)::before,
  label:has(:checked) + label::before {
    opacity: 0;
  }
  span {
    display: grid;
    flex: 1;
    place-items: center;
    min-height: 38px;
    padding: 4px 15px;
    border-radius: max(0px, var(--r) - 3px);
    font: 600 var(--label-size) / 1.2 var(--knob-font);
    text-align: center;
  }
  /* Five short ones fit on a phone. Nothing would say that there are more behind the edge. */
  @media (max-width: 480px) {
    fieldset:has(label:nth-of-type(5)) span {
      padding-inline: 7px;
      font-size: 14px;
    }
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
  span {
    transition: color 0.2s;
  }
  label:hover :not(:checked) + span {
    background: color-mix(in srgb, var(--ink) 7%, #0000);
  }
  label :checked + span {
    color: var(--onfill);
  }
  @supports not (anchor-name: --chosen) {
    fieldset::before {
      display: none;
    }
    label :checked + span {
      background: var(--fill);
    }
  }
  :focus-visible + span {
    outline: 2px solid var(--acc);
    outline-offset: -4px;
  }
  /* On the main colour, which in the dark is that of the ring. */
  :checked:focus-visible + span {
    outline-color: var(--onfill);
  }
  label:active :not(:checked) + span {
    background: color-mix(in srgb, var(--ink) 14%, #0000);
  }
  @media (forced-colors: active) {
    :checked + span {
      background: Highlight;
      color: HighlightText;
      forced-color-adjust: none;
    }
  }
</style>
