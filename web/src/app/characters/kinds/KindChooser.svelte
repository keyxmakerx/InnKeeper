<script lang="ts">
  import type { BuiltInKind } from "../../../protocol/BuiltInKind";
  import type { Kind } from "../../../protocol/Kind";
  import Button from "../../../ui/Button.svelte";
  import Dialog from "../../../ui/Dialog.svelte";
  import KindBadge from "../../../ui/KindBadge.svelte";
  import { builtInLook } from "../story/values";

  type Props = {
    kinds: readonly Kind[];
    onclose: () => void;
    /** `name` is what a new one is called until the user names it. */
    onpick: (kind: BuiltInKind, name: string) => void;
    onown: (kind: Kind) => void;
    onnew: () => void;
  };

  let { kinds, onclose, onpick, onown, onnew }: Props = $props();
  let open = $state(true);

  const builtIn = [
    { kind: "faction", name: "New group", about: "A family, a guild, a crew" },
    { kind: "thing", name: "New thing", about: "Something to hold, use or fear" },
    { kind: "plot", name: "New plot", about: "Only the narrator knows it" },
    { kind: "other", name: "Something new", about: "Anything else" },
  ] as const;

  /** Only after the dialog has closed, because that moves the focus. */
  let then: (() => void) | undefined;
  function pick(next: () => void) {
    then = next;
    open = false;
  }
  function closed() {
    onclose();
    then?.();
  }
</script>

<Dialog bind:open title="What are you adding?" onclose={closed}>
  <ul aria-label="InnKeeper’s kinds">
    {#each builtIn as { kind, name, about } (kind)}
      <li>
        <button type="button" onclick={() => pick(() => onpick(kind, name))}>
          <KindBadge {...builtInLook(kind)} /><span>{about}</span>
        </button>
      </li>
    {/each}
  </ul>
  {#if kinds.length}
    <h3>Your own kinds</h3>
    <ul aria-label="Your own kinds">
      {#each kinds as kind (kind.id)}
        <li>
          <button type="button" onclick={() => pick(() => onown(kind))}>
            <KindBadge label={kind.name} icon={kind.icon} accent={kind.accent} />
          </button>
        </li>
      {/each}
    </ul>
  {/if}
  {#snippet actions()}
    <Button icon="add" onclick={() => pick(onnew)}>Make your own kind</Button>
  {/snippet}
</Dialog>

<style>
  ul {
    display: grid;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  h3 {
    margin: 18px 0 4px;
    color: var(--mut);
    font: 600 14px/1.4 var(--ui);
  }
  button {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px 14px;
    width: 100%;
    min-height: 48px;
    padding: 6px 10px;
    border-bottom: 1px solid var(--line);
    border-image: var(--rule) 1;
    text-align: left;
  }
  button:hover {
    background: linear-gradient(90deg, #0000, var(--soft) 12% 88%, #0000);
  }
  span {
    color: var(--mut);
    font-size: 14px;
  }
</style>
