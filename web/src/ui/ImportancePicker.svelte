<script lang="ts">
  import { type Importance, importanceHints, importanceNames, importances } from "./importance";

  type Props = {
    /** "Importance", or more when it is only for one story. */
    label?: string;
    /** Under a heading that already says it. */
    unseen?: boolean;
    value: Importance;
    onchange?: (value: Importance) => void;
  };

  let { label = "Importance", unseen = false, value = $bindable(), onchange }: Props = $props();
  const id = $props.id();
  const reached = $derived(importances.indexOf(value));
</script>

<fieldset aria-describedby="{id}-hint">
  <legend class={{ unseen }}>{label}</legend>
  <div class="steps">
    {#each importances as step, index (step)}
      <label class={{ on: index <= reached }}>
        <input
          type="radio"
          name={id}
          value={step}
          bind:group={value}
          onchange={() => onchange?.(step)}
        />
        <span class="mark"></span>
        {importanceNames[step]}
      </label>
    {/each}
  </div>
</fieldset>
<p id="{id}-hint" aria-live="polite">{importanceHints[value]}</p>

<style>
  fieldset {
    position: relative;
  }
  legend {
    font-weight: 700;
  }
  .steps {
    container: steps / inline-size;
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
  }
  label {
    position: relative;
    min-height: 54px;
    padding: 30px 0 4px;
    color: var(--mut);
    font-size: 14px;
    font-weight: 600;
    text-align: center;
  }
  @container steps (max-width: 400px) {
    label {
      font-size: 12.5px;
    }
  }
  /* Beside a wide text: every second word a line lower, so that none runs into the next. */
  @container steps (max-width: 330px) {
    label:nth-child(even) {
      padding-top: 46px;
    }
  }
  label:hover {
    color: var(--ink);
  }
  label:has(:checked) {
    color: var(--ink);
    font-weight: 700;
  }
  /* The line that joins the marks. */
  label::before {
    content: "";
    position: absolute;
    inset: 13px 0 auto;
    height: 4px;
    background: var(--edge);
  }
  label:first-child::before {
    left: 50%;
  }
  label:last-child::before {
    right: 50%;
  }
  .on::before {
    background: var(--acc);
  }
  /* It ends at the chosen mark. */
  label:has(:checked)::before {
    background: linear-gradient(to right, var(--acc) 50%, var(--edge) 50%);
  }
  label:first-child:has(:checked)::before {
    background: var(--edge);
  }
  label:last-child:has(:checked)::before {
    background: var(--acc);
  }
  .mark {
    position: absolute;
    top: 7px;
    left: calc(50% - 8px);
    width: 16px;
    height: 16px;
    border-radius: min(var(--r), 2px);
    background: var(--edge);
    rotate: 45deg;
  }
  .on .mark {
    background: var(--acc);
  }
  :checked + .mark {
    outline: 3px solid var(--bg);
    box-shadow: 0 0 0 5px var(--acc);
  }
  :focus-visible + .mark {
    box-shadow: 0 0 0 7px var(--acc);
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
    margin-top: 6px;
    color: var(--mut);
    font-size: 14px;
  }
  @media (max-width: 640px) {
    label {
      font-size: 13px;
      letter-spacing: -0.01em;
    }
  }
</style>
