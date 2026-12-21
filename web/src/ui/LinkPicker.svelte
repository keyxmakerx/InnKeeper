<script lang="ts" module>
  import type { IconName } from "./icons";
  import type { Accent } from "./theme";

  export type Linkable = {
    id: string;
    name: string;
    kind: { label: string; icon: IconName; accent: Accent };
  };

  const SHOWN = 8;
</script>

<script lang="ts">
  import "./control.css";
  import "./tags.css";
  import Field from "./Field.svelte";
  import Icon from "./Icon.svelte";
  import KindBadge from "./KindBadge.svelte";

  type Props = {
    label?: string;
    /** Under a heading that already says it. */
    unseen?: boolean;
    hint?: string;
    /** Goes to one that is linked. */
    onopen?: (id: string) => void;
    /** Everything that could be linked, in the order to offer it. */
    options: readonly Linkable[];
    /** Ids. One that is not among the options is kept, and shown as missing. */
    chosen: string[];
    onchange?: (chosen: string[]) => void;
  };

  let {
    label = "Links",
    unseen,
    hint,
    onopen,
    options,
    chosen = $bindable(),
    onchange,
  }: Props = $props();

  const id = $props.id();
  let typed = $state("");
  let open = $state(false);
  let at = $state(0);
  let input: HTMLInputElement;

  const byId = $derived(new Map(options.map((option) => [option.id, option])));
  const linked = $derived(
    chosen.map((one) => ({
      id: one,
      name: byId.get(one)?.name ?? "Something that is no longer here",
      kind: byId.get(one)?.kind,
    })),
  );
  const matches = $derived.by(() => {
    if (!open) return [];
    const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
    const taken = new Set(chosen);
    const found: Linkable[] = [];
    for (const option of options) {
      if (taken.has(option.id)) continue;
      const text = `${option.name} ${option.kind.label}`.toLowerCase();
      if (words.every((word) => text.includes(word))) found.push(option);
      if (found.length === SHOWN) break;
    }
    return found;
  });

  function set(next: string[]) {
    chosen = next;
    onchange?.(next);
  }

  function pick(option: Linkable | undefined) {
    if (!option) return;
    set([...chosen, option.id]);
    typed = "";
    at = 0;
    open = false;
  }

  function key(event: KeyboardEvent) {
    if (event.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        open = true;
        at = 0;
      } else if (matches.length) {
        at = (at + (event.key === "ArrowDown" ? 1 : matches.length - 1)) % matches.length;
      }
    } else if (event.key === "Enter" && open) {
      event.preventDefault();
      pick(matches[at]);
    } else if (event.key === "Escape" && open) {
      // Closes the list and not the dialog around it.
      event.preventDefault();
      event.stopPropagation();
      open = false;
    }
  }
</script>

<Field {label} {unseen} {hint}>
  {#snippet control(links)}
    <div class="tags">
    {#if chosen.length}
      <ul aria-label="{label}, added">
        {#each linked as { id: one, name, kind } (one)}
          <li>
            {#if onopen && kind}
              <button type="button" class="go" onclick={() => onopen(one)}>{name}</button>
            {:else}
              <span class={{ gone: !kind }}>{name}</span>
            {/if}
            <button
              type="button"
              class="drop"
              aria-label="Remove {name}"
              onclick={() => {
                set(chosen.filter((other) => other !== one));
                input.focus();
                open = false;
              }}
            >
              <Icon name="close" size={12} />
            </button>
          </li>
        {/each}
      </ul>
    {/if}
    <div class="find">
      <input
        {...links}
        bind:this={input}
        class="control"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls="{id}-list"
        aria-activedescendant={open && matches[at] ? `${id}-${at}` : undefined}
        autocomplete="off"
        placeholder="Link something"
        bind:value={typed}
        oninput={() => {
          open = true;
          at = 0;
        }}
        onclick={() => (open = true)}
        onkeydown={key}
        onblur={() => (open = false)}
      />
      <ul id="{id}-list" class="list" role="listbox" aria-label="Matches" hidden={!open}>
        {#each matches as option, index (option.id)}
          <!-- The keyboard is handled by the box above, which keeps the focus. -->
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <li
            id="{id}-{index}"
            role="option"
            aria-selected={index === at}
            onpointerdown={(event) => event.preventDefault()}
            onclick={() => pick(option)}
          >
            <span class="name">{option.name}</span>
            <KindBadge {...option.kind} />
          </li>
        {/each}
      </ul>
      {#if open && !matches.length}<p class="none" role="status">Nothing found.</p>{/if}
    </div>
    </div>
  {/snippet}
</Field>

<style>
  ul:not(.list) {
    display: contents;
  }
  .go {
    align-self: stretch;
    text-align: left;
  }
  .go:hover {
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .gone {
    color: var(--mut);
    font-style: italic;
  }
  .name {
    flex: 1;
    min-width: 0;
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  .find {
    position: relative;
  }
  .list:not([hidden]):not(:empty),
  .none {
    position: absolute;
    top: calc(100% + 4px);
    left: 0;
    z-index: 4;
    width: max-content;
    min-width: 100%;
    max-width: min(340px, 80vw);
    padding: 5px;
    border: 1.5px solid var(--edge);
    border-radius: var(--r);
    background: var(--panel);
    box-shadow: 0 8px 24px #0006;
  }
  .none {
    padding: 10px 12px;
    color: var(--mut);
  }
  .list li {
    display: flex;
    max-width: none;
    align-items: center;
    gap: 14px;
    min-height: 42px;
    padding: 0 9px;
    border-radius: 4px;
    background: none;
    font-size: 15px;
    cursor: pointer;
  }
  .list li:hover,
  .list [aria-selected="true"] {
    background: var(--soft);
  }
</style>
