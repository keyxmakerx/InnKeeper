<script lang="ts">
  import type { ServiceRef } from "../../protocol/ServiceRef";
  import Button from "../../ui/Button.svelte";
  import { toast } from "../../ui/toasts.svelte";
  import type { Choice } from "../ai/mine.svelte";
  import { sameService } from "../ai/stream";
  import type { Story } from "./story.svelte";

  type Props = { story: Story; models: readonly Choice[] };
  let { story, models }: Props = $props();

  const readers = $derived(story.saved?.readers ?? []);
  const nameOf = (service: ServiceRef) =>
    models.find(({ ref }) => sameService(ref.service, service))?.service;

  async function takeBack(service: ServiceRef) {
    const name = nameOf(service);
    if (!(await story.disallow(service))) return;
    toast(`${name ?? "The service"} is asked about again before it reads more`);
  }
</script>

<section aria-labelledby="readers">
  <h3 id="readers">AI services that may read this story</h3>
  {#if readers.length > 0}
    <ul>
      {#each readers as service (JSON.stringify(service))}
        {const name = $derived(nameOf(service))}
        <li>
          <span>{name ?? "A service that is no longer there"}</span>
          <Button
            small
            aria-label="Take it back from {name ?? 'the service that is gone'}"
            onclick={() => takeBack(service)}>Take it back</Button
          >
        </li>
      {/each}
    </ul>
    <p>Taking it back stops anything more from being sent. What a service has read, it has read.</p>
  {:else}
    <p>None yet. You are asked before the first one reads anything.</p>
  {/if}
</section>

<style>
  section {
    display: grid;
    gap: 8px;
  }
  h3 {
    font: 600 16px/1.4 var(--ui);
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    min-height: 48px;
    border-bottom: 1px solid var(--line);
    border-image: var(--rule) 1;
  }
  span {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  p {
    color: var(--mut);
    font-size: 15px;
  }
</style>
