<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import "../../ui/control.css";
  import { NAME } from "../assistant/name";
  import { askKeeper } from "../assistant/opener.svelte";

  type Props = {
    people: readonly { id: string; name: string }[];
    /** Saves it. Whoever has an age then is not in `people` any more. */
    onage: (id: string, age: number) => void | Promise<unknown>;
    /** Closes what this stands in, which would cover the assistant. Without it the assistant
     * is not offered. */
    onleave?: () => void;
  };
  let { people, onage, onleave }: Props = $props();
  const note = $props.id();

  let failed = $state(false);

  async function take(id: string, field: HTMLInputElement) {
    const typed = field.value.trim();
    if (!/^\d{1,6}$/.test(typed)) return void (field.value = "");
    failed = false;
    try {
      await onage(id, Number(typed));
    } catch {
      failed = true;
    }
  }

  function ask() {
    const ages = people.map(({ id }) => id);
    onleave?.();
    askKeeper({ ages });
  }
</script>

<!-- Who has no stated age yet, with a box for each. It asks for the age somebody has, and
     never for one that a level needs. -->
<fieldset aria-describedby={note}>
  <legend>Whose age is missing</legend>
  <p id={note}>
    Until everybody here, also whom you play, is stated to be 18 or over, the characters hold back and never
    make the first move. Give each the age they have in the story.
  </p>
  {#each people as { id, name } (id)}
    <label>
      <span>{name || "No name"}</span>
      <input
        class="control"
        inputmode="numeric"
        maxlength="6"
        autocomplete="off"
        aria-label="Age of {name || 'somebody with no name'}"
        onchange={(event) => void take(id, event.currentTarget)}
      />
    </label>
  {/each}
  {#if onleave}<Button icon="lamp" onclick={ask}>Ask {NAME} for these ages</Button>{/if}
  {#if failed}<p role="alert" class="bad">That was not saved. Please try again.</p>{/if}
</fieldset>

<style>
  fieldset {
    width: 100%;
    margin: 6px 0 0;
    padding: 0;
    border: 0;
  }
  legend {
    padding: 0;
    font-weight: 600;
  }
  p {
    margin: 4px 0;
    color: var(--mut);
    font-size: 14px;
    line-height: 1.4;
  }
  .bad {
    color: var(--bad);
  }
  label {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 5px 0;
  }
  span {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  input {
    flex: none;
    width: 90px;
  }
</style>
