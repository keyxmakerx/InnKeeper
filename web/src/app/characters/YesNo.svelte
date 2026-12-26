<script lang="ts">
  type Props = {
    question: string;
    hint?: string;
    /** Undefined until it is answered. There is no guess to start from. */
    value: boolean | undefined;
    /** Somebody tried to go on without answering. */
    missing?: boolean;
  };

  let { question, hint, value = $bindable(), missing = false }: Props = $props();
  const id = $props.id();
</script>

<!-- A question whose wrong guess would do harm, so neither answer is picked. -->
<fieldset aria-describedby={hint ? `${id}-hint ${id}-missing` : `${id}-missing`}>
  <legend>{question}</legend>
  {#if hint}<p id="{id}-hint">{hint}</p>{/if}
  <div>
    {#each [true, false] as answer (answer)}
      <label>
        <input
          type="radio"
          name={id}
          checked={value === answer}
          onchange={() => (value = answer)}
        />{answer ? "Yes" : "No"}
      </label>
    {/each}
  </div>
  <p class="missing" id="{id}-missing" role="status">
    {missing && value === undefined ? "Please answer this one." : ""}
  </p>
</fieldset>

<style>
  fieldset {
    min-width: 0;
  }
  legend {
    margin-bottom: 6px;
    font: 600 15px/1.4 var(--ui);
  }
  p {
    margin: 0;
    color: var(--mut);
    font-size: 14px;
  }
  div {
    display: flex;
    gap: 18px;
  }
  label {
    display: inline-flex;
    align-items: center;
    gap: 9px;
    min-height: 44px;
    cursor: pointer;
  }
  input {
    appearance: none;
    width: 18px;
    height: 18px;
    margin: 0;
    border: 1.5px solid var(--edge);
    border-radius: var(--r-round);
    background: var(--field);
    cursor: pointer;
  }
  input:checked {
    border: 5.5px solid var(--acc);
    background: var(--onacc);
  }
  .missing {
    color: var(--bad);
    font-weight: 600;
  }
  @media (forced-colors: active) {
    input {
      appearance: auto;
    }
  }
</style>
