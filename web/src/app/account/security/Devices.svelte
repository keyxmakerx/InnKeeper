<script lang="ts">
  import type { SessionInfo } from "../../../protocol/SessionInfo";
  import Button from "../../../ui/Button.svelte";
  import Notice from "../../../ui/Notice.svelte";
  import { orSignedOut } from "../account.svelte";
  import { ApiFailure, endOtherSessions, endSession } from "../api";
  import { words } from "../words";
  import type { Names } from "./names.svelte";
  import { when } from "./when";

  type Props = {
    list: SessionInfo[];
    names: Names;
    /** Some may be gone. */
    onchange: () => Promise<void>;
  };

  let { list, names, onchange }: Props = $props();
  let problem = $state<string>();
  /** The id of the one that is being signed out, or "all". */
  let ending = $state<string>();

  // The one in use stands first, whatever the others did since.
  const sorted = $derived(list.toSorted((a, b) => Number(b.current) - Number(a.current)));
  const title = ({ id, current }: SessionInfo) =>
    names.of(id)?.name ?? (current ? "This device" : "A device without a name");
  const line = ({ current, created_at, last_seen_at, trusted }: SessionInfo) =>
    [
      current ? "This one." : `Last used ${when(last_seen_at)}.`,
      `Signed in ${when(created_at)}.`,
      trusted ? "Stays open for 30 days." : "",
    ].join(" ");

  async function end(which: string, work: () => Promise<unknown>) {
    if (ending) return;
    ending = which;
    problem = undefined;
    try {
      await orSignedOut(work).catch((error: unknown) => {
        // It is over already, which is what was asked for.
        if (!(error instanceof ApiFailure) || error.code !== "not_found") throw error;
      });
      await onchange();
    } catch (error) {
      problem = words(error);
    } finally {
      ending = undefined;
    }
  }
</script>

{#if problem}<Notice look="problem">{problem}</Notice>{/if}
<ul>
  {#each sorted as one (one.id)}
    <li>
      <span>
        <b>{title(one)}</b>
        <small>{line(one)}</small>
      </span>
      {#if !one.current}
        <Button
          small
          busy={ending === one.id}
          aria-label="Sign out {title(one)}"
          onclick={() => end(one.id, () => endSession(one.id))}
        >
          Sign out
        </Button>
      {/if}
    </li>
  {/each}
</ul>
{#if list.length > 1}
  <Button icon="leave" busy={ending === "all"} onclick={() => end("all", endOtherSessions)}>
    Sign out everywhere else
  </Button>
{/if}
<p>The names are locked away with your stories. The server only sees times.</p>

<style>
  ul {
    margin: 0 0 14px;
    padding: 0;
    list-style: none;
  }
  li {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    min-height: 58px;
  }
  small {
    display: block;
    color: var(--mut);
    font-size: 14px;
  }
  p {
    margin-top: 12px;
    color: var(--mut);
    font-size: 14px;
  }
</style>
