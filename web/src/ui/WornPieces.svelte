<script lang="ts">
  import type { Snippet } from "svelte";
  import Button from "./Button.svelte";
  import { cleanWords, type Garment, longestName, wornStates } from "./ledger";
  import LedgerRow from "./LedgerRow.svelte";
  import Segments from "./Segments.svelte";
  import Switch from "./Switch.svelte";
  import TextField from "./TextField.svelte";

  type Props = {
    pieces: readonly Garment[];
    onchange: (pieces: Garment[]) => void;
    /** Who alone knows of a secret piece, in words. Without it, none can be secret. */
    onlyThey?: string;
    /** A new piece is secret, such as on the page of someone away. */
    unseen?: boolean;
    /** Which one is unfolded, so that a list with other lines keeps one open. */
    open?: string;
    /** Beside "Add a piece". */
    more?: Snippet;
  };

  let { pieces, onchange, onlyThey, unseen = false, open = $bindable(), more }: Props = $props();
  let last = $state<HTMLElement>();
  const states = wornStates.map((value) => ({ value: value as string, label: value[0]!.toUpperCase() + value.slice(1) }));
  const known = (state: string) => wornStates.some((one) => one === state);

  function change(id: string, part: Partial<Garment>) {
    onchange(pieces.map((one) => (one.id === id ? { ...one, ...part, fresh: undefined } : one)));
  }
  function add() {
    const id = crypto.randomUUID();
    onchange([...pieces, { id, name: "", state: "worn", ...(unseen ? { secret: true } : {}) }]);
    open = id;
    requestAnimationFrame(() => last?.previousElementSibling?.querySelector<HTMLInputElement>("[data-name] input")?.focus());
  }
</script>

<!-- Pieces of clothing, as lines of a list that is around this. -->
{#each pieces as one (one.id)}
  <!-- By itself, so that what is being typed stays when only something else changes. -->
  {const saved = $derived(one.name)}
  <LedgerRow piece name={one.name || "New piece"} open={open === one.id} ontoggle={() => (open = open === one.id ? undefined : one.id)} fresh={one.fresh} secret={one.secret ? onlyThey : undefined}>
    {#snippet value()}<span class={["state", { plain: one.state === "worn", off: one.state === "off" }]}>{one.state}</span>{/snippet}
    <Segments label="How {one.name || "it"} is" options={states} value={one.state} onchange={(state) => change(one.id, { state })} />
    <TextField
      label="Or in your own words"
      value={known(one.state) ? "" : one.state}
      placeholder="such as soaked, or half laced"
      maxlength={longestName}
      onchange={(event) => {
        const state = cleanWords(event.currentTarget.value, longestName);
        if (state) change(one.id, { state });
      }}
    />
    <div data-name>
      <TextField label="What it is" value={saved} maxlength={longestName} onchange={(event) => change(one.id, { name: cleanWords(event.currentTarget.value, longestName) })} />
    </div>
    {#if onlyThey}<Switch label={onlyThey} checked={one.secret ?? false} onchange={(event) => change(one.id, { secret: event.currentTarget.checked })} />{/if}
    <div>
      <Button small icon="remove" onclick={() => onchange(pieces.filter(({ id }) => id !== one.id))}>Remove {one.name.toLowerCase() || "this piece"}</Button>
    </div>
  </LedgerRow>
{/each}
<li class="more" bind:this={last}><Button small icon="add" onclick={add}>Add a piece</Button>{@render more?.()}</li>

<style>
  .state {
    display: inline-block;
    padding: 1px 9px;
    border: 1.5px solid var(--voice);
    border-radius: min(var(--r), 3px);
    font-size: 15px;
    font-weight: 600;
  }
  .state.plain {
    padding-inline: 0;
    border-color: transparent;
    color: var(--mut);
    font-weight: 400;
  }
  .state.off {
    border-color: var(--edge);
    border-style: dashed;
    color: var(--mut);
  }
  .more {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    padding: 8px 0 10px calc(var(--margin, 104px) + 13px);
    border-bottom: 1px solid var(--line);
    border-image: var(--rule) 1;
  }
  @media (max-width: 640px) {
    .more {
      padding-left: calc(var(--margin, 92px) + 13px);
    }
  }
</style>
