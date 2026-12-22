<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Switch from "../../ui/Switch.svelte";
  import type { Data } from "../data";
  import { address } from "../shell/address";
  import type { Company } from "./company.svelte";
  import Everyone from "./Everyone.svelte";
  import { leave } from "./join";
  import { keepOwn } from "./keep";
  import { listed, why } from "./words";

  type Props = { data: Data; company: Company; open: boolean };
  let { data, company, open = $bindable() }: Props = $props();

  const room = $derived(company.room);
  const host = $derived(company.host);
  let first = $derived(room.role === "host" && room.book.now.everyone_first);
  let leaving = $state(false);
  let copy = $state(true);
  let erase = $state(false);
  let busy = $state(false);
  let problem = $state("");

  async function go() {
    if (room.role !== "player") return;
    busy = true;
    problem = "";
    try {
      // First, because afterwards nothing of it can be read any more.
      if (copy && !room.book.now.kept) await keepOwn(data, room.store, room.book);
      await leave(room.server, room.book, erase);
      location.hash = address.joined(room.book.id);
    } catch (error) {
      problem = why(error);
    } finally {
      busy = false;
    }
  }
</script>

<Dialog title="Who plays" side bind:open>
  <Everyone {company} />
  <div class="stack">
    {#if room.role === "host"}
      {const { book, table } = $derived(room)}
      <Button icon="add" href={address.together(book.now.chat)}>Invite somebody</Button>
      <Switch
        label="Everyone writes once first"
        hint="The characters wait until each of you who is here had a turn. Otherwise they answer 5 seconds after the last one stops writing."
        bind:checked={
          () => first,
          (on) => {
            first = on;
            void book.change((now) => ({ ...now, everyone_first: on }));
          }
        }
      />
      <Notice>
        {table.elsewhere
          ? "The story plays in another window of yours."
          : "The story runs in this window. Keep it open while you play, or the characters wait."}
      </Notice>
    {:else}
      <Notice title="{host} is the host">
        {listed(room.store.services.map(({ name }) => name)) || "No AI"} reads the story and answers for the
        characters. {host} keeps their secrets and memories.
      </Notice>
      <Button icon="leave" onclick={() => ((problem = ""), (leaving = true))}>Leave the story</Button>
    {/if}
  </div>
</Dialog>

<Dialog title="Leave the story?" bind:open={leaving}>
  {#if room.role === "player"}
    <p>
      What you wrote stays under {room.book.now.persona.name}’s name, unless you delete it now. Copies, and
      what the AI remembered, keep it. You come back only by a new link.
    </p>
    <div class="stack">
      {#if !room.book.now.kept}
        <Switch
          look="box"
          label="Keep a copy for myself"
          hint="A story of your own, with what you could read. Once you have left there is no other way to get one."
          bind:checked={copy}
        />
      {/if}
      <Switch look="box" label="Delete what I wrote" bind:checked={erase} />
      {#if problem}<Notice look="problem">{problem}</Notice>{/if}
    </div>
  {/if}
  {#snippet actions()}
    <Button onclick={() => (leaving = false)}>Cancel</Button>
    <Button look="danger" {busy} onclick={go}>Leave</Button>
  {/snippet}
</Dialog>

<style>
  .stack {
    display: grid;
    gap: 14px;
    justify-items: start;
    margin-top: 18px;
  }
</style>
