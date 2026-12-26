<script lang="ts">
  import type { LedgerLine } from "../../protocol/LedgerLine";
  import type { Speaker } from "../../ui/cast";
  import Portrait from "../../ui/Portrait.svelte";
  import Row from "../../ui/Row.svelte";
  import type { SeenPage } from "./seen.svelte";

  type Props = { pages: readonly SeenPage[]; face: (id: string) => Speaker };
  let { pages, face }: Props = $props();

  function nameOf(line: LedgerLine): string {
    if (typeof line === "string") return line[0]!.toUpperCase() + line.slice(1);
    return "piece" in line ? line.piece : line.other;
  }
</script>

<!-- What is true now, for somebody who plays along. The host's Ledger decides it, so nothing can be changed here. -->
{#each pages as { id, place, lines }, at (id)}
  {const who = $derived(face(id))}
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
