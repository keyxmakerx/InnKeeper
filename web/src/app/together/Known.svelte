<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import Button from "../../ui/Button.svelte";
  import { toast } from "../../ui/toasts.svelte";
  import type { HostRoom } from "./room.svelte";
  import { why } from "./words";

  let { room }: { room: HostRoom } = $props();

  type State = "known" | "not met" | "out of sight";
  let cast = $state.raw<{ id: string; name: string; now: State }[]>([]);
  let busy = $state(false);

  const about: Record<State, string> = {
    known: "The others know them",
    "not met": "Nobody has met them yet. They come in with their first scene",
    "out of sight": "The others do not know that they are there, until they speak in front of somebody",
  };

  let gone = false;
  async function look() {
    const { store, book } = room;
    const here = await store.people();
    if (!here || gone) return;
    const { personas, cast: all } = here.roleplay;
    const ids = all.map(({ piece }) => piece).filter((id) => !personas.some((one) => one.id === id));
    const { known } = store;
    const { met, unseen } = book.now.known;
    const stateOf = (id: string): State => (known.includes(id) ? "known" : met.includes(id) || unseen.includes(id) ? "out of sight" : "not met");
    cast = ids.flatMap((id) => {
      const piece = here.pieces.get(id);
      return piece ? [{ id, name: piece.name, now: stateOf(id) }] : [];
    });
  }
  const stop = untrack(() => room.store.onchange(() => void look()));
  void look();
  onDestroy(() => {
    gone = true;
    stop();
  });

  async function show(id: string, isShown: boolean) {
    busy = true;
    try {
      await room.store.reveal(id, isShown);
      await look();
    } catch (error) {
      toast(why(error));
    }
    busy = false;
  }
</script>

<!-- For the host: whom of the characters the others know about. -->
{#if cast.length}
  <h3 id="known">Whom the others know</h3>
  <ul aria-labelledby="known">
    {#each cast as { id, name, now } (id)}
      <li>
        <p><b>{name}</b><span>{about[now]}</span></p>
        {#if now !== "known"}
          <Button small disabled={busy} aria-label="Show now: {name}" onclick={() => show(id, true)}>Show now</Button>
        {/if}
        {#if now !== "out of sight"}
          <Button small disabled={busy} aria-label="Keep out of sight: {name}" onclick={() => show(id, false)}>Keep out of sight</Button>
        {/if}
      </li>
    {/each}
  </ul>
{/if}

<style>
  h3 {
    margin: 0;
    font: 700 19px/1.3 var(--head);
  }
  ul {
    width: 100%;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    padding: 10px 0;
  }
  li + li {
    border-top: 1px solid var(--line);
    border-image: var(--rule) 1;
  }
  p {
    flex: 1 1 170px;
    margin: 0;
    line-height: 1.35;
    overflow-wrap: anywhere;
  }
  b,
  span {
    display: block;
  }
  span {
    color: var(--mut);
    font-size: 14px;
  }
</style>
