<script lang="ts">
  import { onDestroy } from "svelte";
  import { forLedger, RoleplayLedger } from "../../engine/ledger";
  import type { LedgerLine } from "../../protocol/LedgerLine";
  import type { Speaker } from "../../ui/cast";
  import Portrait from "../../ui/Portrait.svelte";
  import Row from "../../ui/Row.svelte";
  import type { Story } from "../chat/story.svelte";

  type Props = { story: Story; face: (id: string) => Speaker };
  let { story, face }: Props = $props();

  let core: RoleplayLedger | undefined;
  onDestroy(() => core?.close());

  /** Only what whom this person plays has seen. What is covered stays out of it. */
  const pages = $derived.by(() => {
    const { saved, branch } = story;
    if (!saved) return [];
    core?.close();
    core = new RoleplayLedger(saved.ledger);
    core.setChat(0, branch.map(forLedger));
    const here = [saved.playing, ...story.stage];
    const others = saved.cast.map(({ piece }) => piece).filter((one) => !here.includes(one));
    return [...here, ...others].flatMap((id) => {
      const page = core!.page(id, { character: saved.playing });
      const isHere = here.includes(id);
      if (page.last_seen === null || (!isHere && page.lines.length === 0)) return [];
      const ago = branch.length - 1 - page.last_seen;
      const seen = isHere ? "" : `, ${ago} ${ago === 1 ? "message" : "messages"} ago`;
      return [{ id, who: face(id), place: `${page.place?.place || "Somewhere"}${seen}`, lines: page.lines }];
    });
  });

  function nameOf(line: LedgerLine): string {
    if (typeof line === "string") return line[0]!.toUpperCase() + line.slice(1);
    return "piece" in line ? line.piece : line.other;
  }
</script>

<!-- What is true now, for somebody who plays along. The host's Ledger decides it, so nothing can be changed here. -->
{#each pages as { id, who, place, lines }, at (id)}
  <Row title={who.name} line={place} open={at === 0}>
    {#snippet end()}<Portrait name={who.name} src={who.src} accent={who.accent} size="tiny" />{/snippet}
    <dl>
      {#each lines as one, index (index)}
        <dt>{nameOf(one.line)}</dt>
        <dd>{one.now}{one.last_seen ? " (when last seen)" : ""}{one.secret ? " (secret)" : ""}</dd>
      {:else}
        <dt>Nothing yet</dt>
      {/each}
    </dl>
  </Row>
{:else}
  <p>Nothing is written down yet.</p>
{/each}

<style>
  dl {
    display: grid;
    grid-template-columns: minmax(80px, auto) 1fr;
    gap: 6px 14px;
    margin: 0;
  }
  dt {
    color: var(--mut);
  }
  dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
</style>
