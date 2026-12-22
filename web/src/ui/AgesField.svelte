<script lang="ts">
  import "./control.css";
  import { grown } from "./library";
  import Portrait from "./Portrait.svelte";
  import type { Accent } from "./theme";

  type Person = { id: string; name: string; src?: string; accent?: Accent; age?: number };
  type Props = {
    label: string;
    people: readonly Person[];
    onchange: (id: string, age: number | undefined) => void;
  };

  let { label, people, onchange }: Props = $props();
  const note = $props.id();

  function read(typed: string): number | undefined {
    const age = Number(typed);
    return typed.trim() && Number.isInteger(age) && age >= 0 ? age : undefined;
  }
</script>

<!-- The stated age of everyone, where all of them have to be adults. -->
<fieldset>
  <legend>{label}</legend>
  {#each people as { id, name, src, accent, age } (id)}
    <label>
      <Portrait {name} {src} {accent} size="small" /><span>{name}</span>
      <input
        class="control"
        inputmode="numeric"
        maxlength="6"
        autocomplete="off"
        aria-label="Age of {name}"
        aria-invalid={!grown(age) || undefined}
        aria-describedby={grown(age) ? undefined : note}
        value={age ?? ""}
        oninput={(event) => onchange(id, read(event.currentTarget.value))}
      />
    </label>
  {/each}
  {#if !people.every(({ age }) => grown(age))}<p id={note}>Everyone needs an age of 18 or over.</p>{/if}
</fieldset>

<style>
  legend {
    margin-bottom: 8px;
    font-weight: 600;
  }
  label {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 5px 0;
  }
  span {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  label > span:not([aria-hidden]) {
    flex: 1;
  }
  input {
    flex: none;
    width: 90px;
  }
  p {
    margin-top: 4px;
    color: var(--bad);
    font-size: 14px;
  }
</style>
