<script lang="ts">
  import { onMount } from "svelte";
  import type { InviteInfo } from "../../protocol/InviteInfo";
  import type { UserInfo } from "../../protocol/UserInfo";
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import SearchField from "../../ui/SearchField.svelte";
  import { toast } from "../../ui/toasts.svelte";
  import * as api from "../api";
  import { desk } from "../desk.svelte";
  import { Sending } from "../form.svelte";
  import Rows from "../Rows.svelte";
  import { day, words } from "../words";
  import Invite from "./Invite.svelte";
  import Manage from "./Manage.svelte";

  let invites = $state.raw<InviteInfo[]>();
  let users = $state.raw<UserInfo[]>([]);
  let inviting = $state(false);
  let managing = $state.raw<UserInfo>();
  let search = $state("");
  const loading = new Sending();
  const found = $derived.by(() => {
    const wanted = search.trim().toLowerCase();
    return users.filter(({ email }) => email.toLowerCase().includes(wanted));
  });

  const load = () =>
    loading.run(undefined, () =>
      desk.call(async () => {
        const [open, joined] = await Promise.all([api.invites(), api.users()]);
        invites = open;
        users = joined;
      }),
    );
  onMount(load);

  async function cancel({ id }: InviteInfo) {
    try {
      await desk.call(() => api.cancelInvite(id));
      toast("Invite cancelled. Its link no longer works.");
    } catch (error) {
      toast(words(error, { not_found: "Someone has already used this invite." }));
    }
    await load();
  }
</script>

<h1>People</h1>
{#if loading.problem}
  <Notice look="problem">{loading.problem}</Notice>
  <p><Button icon="retry" onclick={load}>Try again</Button></p>
{/if}
{#if invites}
  <section aria-labelledby="invites">
    <header>
      <h2 id="invites">Invites</h2>
      <Button look="main" icon="add" onclick={() => (inviting = true)}>Invite someone</Button>
    </header>
    {#if invites.length}
      <Rows label="Open invites" items={invites}>
        {#snippet row(invite)}
          <span>{invite.note || "No name"}</span>
          <span class="when">Works until {day(invite.expires_at)}</span>
          <Button
            small
            aria-label="Cancel the invite for {invite.note || 'someone without a name'}"
            onclick={() => cancel(invite)}>Cancel</Button
          >
        {/snippet}
      </Rows>
    {:else}
      <p class="quiet">No open invites. People can only join with one.</p>
    {/if}
  </section>

  <section aria-labelledby="users">
    <h2 id="users">Who has joined{users.length ? ` (${users.length})` : ""}</h2>
    {#if users.length}
      <p class="quiet">You see who has an account and nothing about what they write.</p>
      {#if users.length > 8}<SearchField label="Search by email" bind:value={search} />{/if}
      <Rows label="People" items={found}>
        {#snippet row(user)}
          <span>{user.email}</span>
          <span class="when">
            {user.off ? "Switched off" : `Joined ${day(user.created_at)}`}
          </span>
          <Button small aria-label="Manage {user.email}" onclick={() => (managing = user)}
            >Manage</Button
          >
        {/snippet}
      </Rows>
      {#if !found.length}<p class="quiet">Nobody has an address like that.</p>{/if}
    {:else}
      <p class="quiet">
        Nobody has joined yet. This admin account is only for these pages, so to play yourself, make
        an invite and open its link.
      </p>
    {/if}
  </section>
{:else if !loading.problem}
  <p>Opening…</p>
{/if}
<Invite bind:open={inviting} made={load} />
<Manage bind:user={managing} changed={load} />

<style>
  section {
    display: grid;
    gap: 14px;
  }
  header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }
  .quiet {
    color: var(--mut);
  }
</style>
