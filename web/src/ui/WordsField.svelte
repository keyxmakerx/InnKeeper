<script lang="ts">
  import "./control.css";
  import "./tags.css";
  import Field from "./Field.svelte";
  import Icon from "./Icon.svelte";

  type Props = {
    label: string;
    /** Where a heading above already says it. */
    unseen?: boolean;
    words: string[];
    /** In the empty box, such as "Add a word". */
    placeholder?: string;
    hint?: string;
    disabled?: boolean;
    onchange?: (words: string[]) => void;
  };

  let {
    label,
    unseen = false,
    words = $bindable(),
    placeholder = "Add a word",
    hint = "Press Enter or a comma after each one.",
    disabled = false,
    onchange,
  }: Props = $props();

  let typed = $state("");
  let input: HTMLInputElement;

  function set(next: string[]) {
    words = next;
    onchange?.(next);
  }

  function add() {
    const fresh = typed
      .split(",")
      .map((word) => word.trim())
      .filter((word, at, all) => word && all.indexOf(word) === at && !words.includes(word));
    typed = "";
    if (fresh.length) set([...words, ...fresh]);
  }

  function remove(word: string) {
    set(words.filter((other) => other !== word));
    input.focus();
  }
</script>

<Field {label} {unseen} {hint}>
  {#snippet control(links)}
    <div class="tags">
      {#if words.length}
        <ul aria-label="{label}, added">
          {#each words as word (word)}
            <li>
              <span>{word}</span>
              <button
                type="button"
                class="drop"
                aria-label="Remove {word}"
                {disabled}
                onclick={() => remove(word)}
              >
                <Icon name="close" size={12} />
              </button>
            </li>
          {/each}
        </ul>
      {/if}
      <input
        {...links}
        bind:this={input}
        class="control"
        autocomplete="off"
        {disabled}
        {placeholder}
        bind:value={typed}
        onkeydown={(event) => {
          if (event.isComposing) return;
          if (event.key === "Enter" || event.key === ",") {
            event.preventDefault();
            add();
          }
        }}
        onblur={add}
      />
    </div>
  {/snippet}
</Field>

<style>
  /* The box follows the last word, on the same line where there is room. */
  ul {
    display: contents;
  }
</style>
