<script lang="ts">
  import { tick } from "svelte";
  import type { CloseField } from "../../protocol/CloseField";
  import type { CloseWhen } from "../../protocol/CloseWhen";
  import Button from "../../ui/Button.svelte";
  import Panel from "../../ui/Panel.svelte";
  import Row from "../../ui/Row.svelte";
  import Select from "../../ui/Select.svelte";
  import Switch from "../../ui/Switch.svelte";
  import TextArea from "../../ui/TextArea.svelte";
  import TextField from "../../ui/TextField.svelte";
  import { added, CLOSE_LIMITS } from "./close.svelte";

  type Props = {
    fields: readonly CloseField[];
    /** The user's characters, for whom a field can be. */
    people: readonly { id: string; name: string }[];
    line: string;
    onchange: (change: (fields: readonly CloseField[]) => CloseField[]) => void;
  };
  let { fields, people, line, onchange }: Props = $props();

  const whens: Readonly<Record<CloseWhen, string>> = {
    first_move: "At the first move",
    while_close: "While close",
    afterwards: "Afterwards",
    any: "Any of these",
  };
  const times = Object.entries(whens).map(([value, label]) => ({ value, label }));
  /** One that was just added is open, and ready to be named. */
  let fresh = $state<string>();
  let list = $state<HTMLElement>();
  const isFull = $derived(fields.length >= CLOSE_LIMITS.fields);

  const edit = (id: string, part: Partial<CloseField>) =>
    onchange((all) => all.map((one) => (one.id === id ? { ...one, ...part } : one)));
  const remove = (gone: string) => onchange((all) => all.filter(({ id }) => id !== gone));
  async function add() {
    const id = crypto.randomUUID();
    fresh = id;
    const field: CloseField = { id, name: "", text: "", when: "while_close", who: null, every_time: false };
    onchange((all) => added(all, field, CLOSE_LIMITS.fields));
    await tick();
    [...(list?.querySelectorAll("input") ?? [])].at(-2)?.focus();
  }
  const whom = (who: string | null) => [
    { value: "", label: "Everybody" },
    ...people.map(({ id, name }) => ({ value: id, label: name || "Somebody without a name" })),
    ...(who && !people.some(({ id }) => id === who) ? [{ value: who, label: "Somebody who is gone" }] : []),
  ];
</script>

<Panel title="Your own fields" {line}>
  {#snippet action()}<Button icon="add" small disabled={isFull} onclick={add}>Add</Button>{/snippet}
  <div bind:this={list}>
    {#each fields as one (one.id)}
      <Row title={one.name.trim() || "No name yet"} line={one.text.trim() || "Nothing written yet"} open={one.id === fresh}>
        {#snippet end()}<span class="chip">{whens[one.when]}</span>{/snippet}
        <div class="in">
          <TextField
            label="Name"
            maxlength={CLOSE_LIMITS.field_name}
            bind:value={() => one.name, (name) => edit(one.id, { name })}
          />
          <TextArea
            label="What it says"
            rows={2}
            maxlength={CLOSE_LIMITS.field}
            bind:value={() => one.text, (text) => edit(one.id, { text })}
          />
          <div class="two">
            <Select label="When" options={times} bind:value={() => one.when, (when) => edit(one.id, { when: when as CloseWhen })} />
            <Select label="For whom" options={whom(one.who)} bind:value={() => one.who ?? "", (who) => edit(one.id, { who: who || null })} />
          </div>
          <Switch
            label="Every time"
            hint="Otherwise it takes turns with your other fields."
            bind:checked={() => one.every_time, (every_time) => edit(one.id, { every_time })}
          />
          <div>
            <Button icon="remove" small onclick={() => remove(one.id)}>Delete</Button>
          </div>
        </div>
      </Row>
    {:else}
      <p>Such as a pet name, a habit, or how somebody talks when it gets quiet.</p>
    {/each}
  </div>
</Panel>

<style>
  .in { display: grid; gap: 14px; }
  .two { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 180px), 1fr)); gap: 12px; }
  .chip { color: var(--mut); font-size: 13.5px; }
  p { margin: 0; color: var(--mut); font-size: 15px; line-height: 1.45; }
</style>
