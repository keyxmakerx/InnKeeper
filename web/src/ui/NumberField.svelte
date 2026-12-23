<script lang="ts">
  import "./control.css";

  type Props = {
    /** Read aloud. The words around it say it to everyone else. */
    label: string;
    value: number;
    min?: number;
    max: number;
    onchange: (value: number) => void;
  };

  let { label, value, min = 1, max, onchange }: Props = $props();
</script>

<!-- A whole number in the middle of a sentence. -->
<input
  autocomplete="off"
  class="control"
  type="number"
  inputmode="numeric"
  aria-label={label}
  {min}
  {max}
  {value}
  onchange={(event) => {
    const typed = Math.round(event.currentTarget.valueAsNumber);
    const next = Number.isNaN(typed) ? value : Math.min(max, Math.max(min, typed));
    event.currentTarget.value = String(next);
    if (next !== value) onchange(next);
  }}
/>

<style>
  input {
    display: inline-block;
    width: 74px;
    min-height: 34px;
    padding: 0 8px;
    font-weight: 600;
    text-align: right;
  }
  @media (max-width: 640px) {
    input {
      min-height: 44px;
    }
  }
</style>
