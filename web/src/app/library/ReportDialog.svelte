<script lang="ts">
  import type { CatalogueEntry } from "../../protocol/CatalogueEntry";
  import type { ReportReason } from "../../protocol/ReportReason";
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import Notice from "../../ui/Notice.svelte";
  import OptionCards from "../../ui/OptionCards.svelte";
  import { toast } from "../../ui/toasts.svelte.ts";
  import type { Library } from "./library.svelte";
  import { reasons } from "./words";

  type Props = { library: Library; entry: CatalogueEntry; onclose: () => void };
  let { library, entry, onclose }: Props = $props();

  let open = $state(true);
  let reason = $state<ReportReason | "">("");
  let busy = $state(false);
  let failed = $state("");
  const options = (Object.keys(reasons) as ReportReason[]).map((value) => ({ value, ...reasons[value] }));

  async function send() {
    if (!reason) return;
    busy = true;
    failed = "";
    try {
      await library.api.report(entry.id, reason);
      open = false;
      toast("Reported. Whoever runs this server will look at it.");
    } catch (error) {
      failed = library.say(error);
    } finally {
      busy = false;
    }
  }
</script>

<Dialog bind:open wide title="Report this" {onclose}>
  <p>What is wrong with it?</p>
  <OptionCards label="What is wrong with it" {options} bind:value={reason as ReportReason} />
  <p class="quiet">
    Whoever runs this server sees the reason and not who sent it. Someone who has both the server's
    secret key and its database could still test whether a certain account did.
  </p>
  {#if failed}<Notice look="problem">{failed}</Notice>{/if}
  {#snippet actions()}
    <Button onclick={() => (open = false)}>Back</Button>
    <Button look="main" {busy} disabled={!reason} onclick={send}>Send the report</Button>
  {/snippet}
</Dialog>

<style>
  .quiet {
    color: var(--mut);
    font-size: 14px;
  }
</style>
