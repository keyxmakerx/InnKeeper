<script lang="ts">
  import "./control.css";
  import Field from "./Field.svelte";
  import { isNamed, matching, type Suggestion } from "./suggest";

  type Props = {
    label: string;
    hint?: string;
    placeholder?: string;
    options: readonly Suggestion[];
    maxlength: number;
    /** What the box holds. Left out for a box that is emptied once something is picked. */
    value?: string;
    disabled?: boolean;
    onpick: (picked: Suggestion) => void;
    /** Something typed that is none of the options. */
    onown: (name: string) => void;
    onfocus?: () => void;
  };

  let { label, hint, placeholder, options, maxlength, value, disabled, onpick, onown, onfocus }: Props = $props();

  const id = $props.id();
  /** The box keeps what is in it, so nothing is picked until somebody chooses. */
  const keeps = $derived(value !== undefined);
  let typed = $derived(value ?? "");
  let isTyping = $state(false);
  let open = $state(false);
  let at = $state(-1);
  let list = $state<HTMLElement>();

  const tidy = (text: string) => text.replace(/\s+/g, " ").trim();
  const words = $derived(tidy(typed));
  // Until something is typed, what is in the box already hides none of the others.
  const matches = $derived(open ? matching(options, keeps && !isTyping ? "" : words) : []);
  const own = $derived(!keeps && words !== "" && !options.some((one) => isNamed(one, words)));
  const count = $derived(matches.length + (own ? 1 : 0));

  function show() {
    // Near the end of a page the list would open below its edge.
    if (!open) requestAnimationFrame(() => list?.scrollIntoView({ block: "nearest" }));
    open = true;
    at = keeps || !words ? -1 : 0;
  }
  function close() {
    open = isTyping = false;
    at = -1;
  }

  function pick(index: number) {
    const option = matches[index];
    // Emptying the box takes these away.
    const [name, isOwn] = [words, own];
    if (option || !keeps) typed = option && keeps ? option.name : "";
    close();
    if (option) onpick(option);
    else if (isOwn) onown(name);
  }

  function key(event: KeyboardEvent) {
    if (event.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const down = event.key === "ArrowDown";
      if (!open) show();
      if (count) at = at < 0 ? (down ? 0 : count - 1) : (at + (down ? 1 : count - 1)) % count;
      requestAnimationFrame(() => list?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" }));
    } else if (event.key === "Enter") {
      if (open && at >= 0) {
        event.preventDefault();
        pick(at);
      } else if (keeps) leave();
    } else if (event.key === "Escape" && open) {
      // Closes the list and not the dialog around it.
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  }

  function leave() {
    close();
    // Not `words`: while the window around it closes, that can still say what was typed
    // before something was picked, and would save it in place of the pick.
    const now = tidy(typed);
    if (keeps && now !== value) onown(now);
  }
</script>

<!-- A box that suggests while somebody types, and takes words of their own. -->
<Field {label} {hint}>
  {#snippet control(links)}
    <div class="find">
      <input
        {...links}
        class="control"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls="{id}-list"
        aria-activedescendant={open && at >= 0 ? `${id}-${at}` : undefined}
        autocomplete="off"
        {placeholder}
        {maxlength}
        {disabled}
        bind:value={typed}
        oninput={() => {
          isTyping = true;
          show();
        }}
        onclick={show}
        {onfocus}
        onkeydown={key}
        onblur={leave}
      />
      <ul bind:this={list} id="{id}-list" role="listbox" aria-label="{label}, suggestions" hidden={!open || !count}>
        <!-- The keyboard is handled by the box above, which keeps the focus. -->
        {#each matches as option, index (`${option.from ?? ""} ${option.name}`)}
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <li
            id="{id}-{index}"
            role="option"
            aria-selected={index === at}
            onmousedown={(event) => event.preventDefault()}
            onclick={() => pick(index)}
          >
            <b>{option.name}</b>{#if option.from}<span class="from">{option.from}</span>{/if}
            <span class="text">{option.text}</span>
          </li>
        {/each}
        {#if own}
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <li
            id="{id}-{matches.length}"
            role="option"
            aria-selected={at === matches.length}
            onmousedown={(event) => event.preventDefault()}
            onclick={() => pick(matches.length)}
          >
            <b>Use “{words}” as your own</b>
            <span class="text">Then say in a sentence what it means.</span>
          </li>
        {/if}
      </ul>
    </div>
  {/snippet}
</Field>

<style>
  .find {
    position: relative;
  }
  ul:not([hidden]) {
    position: absolute;
    top: calc(100% + 4px);
    left: 0;
    z-index: 4;
    width: 100%;
    max-height: min(320px, 45vh);
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 5px;
    border-radius: var(--r);
    background: var(--panel);
    box-shadow: var(--high);
  }
  li {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 0 10px;
    min-height: 44px;
    padding: 7px 9px;
    border-radius: min(var(--r), 4px);
    font-size: 15px;
    line-height: 1.35;
    cursor: pointer;
  }
  li:hover,
  [aria-selected="true"] {
    background: var(--soft);
  }
  b {
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  .from,
  .text {
    color: var(--mut);
    font-size: 14px;
  }
  .text {
    flex-basis: 100%;
    overflow-wrap: anywhere;
  }
</style>
