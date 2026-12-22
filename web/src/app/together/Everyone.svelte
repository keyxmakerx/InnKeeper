<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Players, { type Player } from "../../ui/Players.svelte";
  import { toast } from "../../ui/toasts.svelte";
  import type { Company } from "./company.svelte";
  import { why } from "./words";

  let { company }: { company: Company } = $props();

  const room = $derived(company.room);
  let taking = $state.raw<Player>();
  let busy = $state(false);
  let problem = $state("");

  async function takeOut(one: Player) {
    if (room.role !== "host") return;
    busy = true;
    problem = "";
    try {
      await room.desk.takeOut(one.id);
      taking = undefined;
      toast(`${one.name} is out`);
      await room.store.meet();
    } catch (error) {
      problem = why(error);
    } finally {
      busy = false;
    }
  }
</script>

<!-- Who plays. The host can take somebody out here. -->
<Players label="Who plays" players={company.players}>
  {#snippet action(one)}
    {#if room.role === "host" && !one.self}
      <Button small aria-label="Take out: {one.name}" onclick={() => ((problem = ""), (taking = one))}>Take out</Button>
    {/if}
  {/snippet}
</Players>

<Dialog title="Take {taking?.name} out?" bind:open={() => taking !== undefined, (open) => open || (taking = undefined)}>
  {#if taking}
    <p>They can’t read or write anything new from this moment. What {taking.persona.name} said stays in the story.</p>
    <p class="gap">They may have kept what they already read.</p>
  {/if}
  {#if problem}<div class="gap"><Notice look="problem">{problem}</Notice></div>{/if}
  {#snippet actions()}
    <Button onclick={() => (taking = undefined)}>Cancel</Button>
    <Button look="danger" {busy} onclick={() => takeOut(taking!)}>Take {taking?.name} out</Button>
  {/snippet}
</Dialog>

<style>
  .gap {
    margin-top: 12px;
  }
</style>
