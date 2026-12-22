<script lang="ts">
  import Button from "../../../ui/Button.svelte";
  import { address } from "../../shell/address";
  import type { Assistant } from "./assistant.svelte";

  let { assistant }: { assistant: Assistant } = $props();
</script>

{#if assistant.choice}
  Goes to {assistant.choice.name} at {assistant.choice.service}.
  <Button small onclick={() => (assistant.asking = true)}>Use another</Button>
{:else if assistant.models.ready}
  No AI is chosen yet. <a href={address.services}>Choose one</a>
{/if}
