<script lang="ts">
  import Notice from "../../ui/Notice.svelte";
  import { type AiError, explain, LOCAL_HELP } from "./problem";

  type Props = {
    problem: AiError;
    /** The service runs on the user's own computer. */
    local?: boolean;
  };

  let { problem, local = false }: Props = $props();
</script>

<!-- What went wrong with a service, and what to do about it. -->
<Notice look="problem">
  <p>{explain(problem.problem)}</p>
  {#if problem.detail}<p class="words">It said: “{problem.detail}”</p>{/if}
  {#if local && problem.problem === "local_silent"}
    <ul>
      {#each Object.entries(LOCAL_HELP) as [program, help] (program)}
        <li><strong>{program}:</strong> {help(location.origin)}</li>
      {/each}
    </ul>
  {/if}
</Notice>

<style>
  .words {
    margin-top: 6px;
    overflow-wrap: anywhere;
  }
  ul {
    display: grid;
    gap: 4px;
    margin-top: 8px;
  }
  li {
    overflow-wrap: anywhere;
  }
</style>
