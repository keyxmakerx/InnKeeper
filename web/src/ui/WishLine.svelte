<script lang="ts">
  import { tick } from "svelte";
  import IconButton from "./IconButton.svelte";

  type Props = {
    line: string;
    /** What it is, for whoever cannot see where it stands. */
    label: string;
    /** Who hears it, where nothing else says so. */
    to?: string;
    /** Never called with an empty line. */
    onchange: (line: string) => void;
    onremove?: () => void;
    max?: number;
  };

  let { line, label, to, onchange, onremove, max = 300 }: Props = $props();
  let draft = $state<string>();
  let box = $state<HTMLTextAreaElement>();
  let all: HTMLElement;

  async function edit() {
    draft = line;
    await tick();
    box?.focus();
  }
  async function done(keep: boolean) {
    if (draft === undefined) return;
    const next = draft.trim();
    const hadFocus = document.activeElement === box;
    draft = undefined;
    if (keep && next && next !== line) onchange(next);
    if (!hadFocus) return;
    await tick();
    all.querySelector("button")?.focus();
  }
</script>

<!-- One line that goes along into the story, and can be changed where it stands. -->
<div class="line" bind:this={all}>
  {#if draft === undefined}
    <p>{line}{#if to}<small>{to}</small>{/if}</p>
    <IconButton icon="edit" label="Change: {label}" onclick={edit} />
    {#if onremove}<IconButton icon="close" label="Take away: {label}" onclick={onremove} />{/if}
  {:else}
    <textarea
      autocomplete="off"
      rows="1"
      maxlength={max}
      aria-label={label}
      bind:this={box}
      bind:value={draft}
      onblur={() => done(true)}
      onkeydown={(event) => {
        if (event.isComposing || (event.key !== "Enter" && event.key !== "Escape")) return;
        // Escape would close the sheet that this stands in.
        event.preventDefault();
        event.stopPropagation();
        void done(event.key === "Enter");
      }}
    ></textarea>
  {/if}
</div>

<style>
  .line {
    display: flex;
    align-items: center;
    min-height: 44px;
  }
  p {
    flex: 1;
    min-width: 0;
    font-weight: 600;
    line-height: 1.3;
    overflow-wrap: anywhere;
  }
  small {
    display: block;
    color: var(--mut);
    font-size: 13px;
    font-weight: 400;
  }
  textarea {
    field-sizing: content;
    flex: 1;
    min-width: 0;
    min-height: 44px;
    padding: 9px 11px;
    border: 1.5px solid var(--edge);
    border-radius: var(--r);
    background: var(--field);
    font-weight: 600;
    line-height: 1.3;
    resize: none;
  }
</style>
