<script lang="ts">
  import { onMount } from "svelte";
  import type { Allowances } from "../../protocol/Allowances";
  import type { Joining } from "../../protocol/Joining";
  import type { InviteInfo } from "../../protocol/InviteInfo";
  import type { UserInfo } from "../../protocol/UserInfo";
  import Button from "../../ui/Button.svelte";
  import Panel from "../../ui/Panel.svelte";
  import Notice from "../../ui/Notice.svelte";
  import SearchField from "../../ui/SearchField.svelte";
  import { toast } from "../../ui/toasts.svelte";
  import * as api from "../api";
  import { desk } from "../desk.svelte";
  import { Sending } from "../form.svelte";
  import Rows from "../Rows.svelte";
  import { day, type Shared, words } from "../words";
  import AllowanceForm from "./AllowanceForm.svelte";
  import Invite from "./Invite.svelte";
  import Manage from "./Manage.svelte";

  let invites = $state.raw<InviteInfo[]>();
  let joining = $state.raw<Joining>();
  let users = $state.raw<UserInfo[]>([]);
  let inviting = $state(false);
  let managing = $state.raw<UserInfo>();
  let limits = $state.raw<Allowances>({
    tokens: { everyone: null, own: [] },
    pictures: { everyone: null, own: [] },
  });
  /** Whose limit is being changed. */
  let limiting = $state.raw<{ of: Shared; user: UserInfo }>();
  /** What people of this kind have who have no number of their own. */
  const limitsOf = (user: UserInfo | undefined): Allowances =>
    user?.visitor && joining
      ? {
          tokens: { ...limits.tokens, everyone: joining.settings.tokens },
          pictures: { ...limits.pictures, everyone: joining.settings.pictures },
        }
      : limits;
  let search = $state("");
  const loading = new Sending();
  const found = $derived.by(() => {
    const wanted = search.trim().toLowerCase();
    return users.filter(({ email }) => email.toLowerCase().includes(wanted));
  });

  const load = () =>
    loading.run(undefined, () =>
      desk.call(async () => {
        const [open, joined, set, rules] = await Promise.all([
          api.invites(),
          api.users(),
          api.allowances(),
          api.joining(),
        ]);
        users = joined;
        limits = set;
        joining = rules;
        invites = open;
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
  <Panel title="Invites" icon="mail">
    {#snippet action()}
      <Button look="main" icon="add" onclick={() => (inviting = true)}>Invite someone</Button>
    {/snippet}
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
      <p class="quiet">No open invites.{joining?.settings.open ? "" : " People can only join with one."}</p>
    {/if}
  </Panel>

  <Panel title={`Who has joined${users.length ? ` (${users.length})` : ""}`} icon="people">
    {#if users.length}
      <p class="quiet">You see who has an account and nothing about what they write.</p>
      {#if users.length > 8}<SearchField label="Search by email" bind:value={search} />{/if}
      <Rows label="People" items={found}>
        {#snippet row(user)}
          <span>{user.email}</span>
          <span class="when">
            {user.visitor ? "Visitor. " : ""}{user.off ? "Switched off" : `Joined ${day(user.created_at)}`}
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
  </Panel>
{:else if !loading.problem}
  <p>Opening…</p>
{/if}
<Invite bind:open={inviting} made={load} />
<Manage
  bind:user={managing}
  limits={limitsOf(managing)}
  visitors={joining?.settings}
  limit={(of) => {
    if (managing) limiting = { of, user: managing };
    managing = undefined;
  }}
  changed={load}
/>
{#if limiting}
  <AllowanceForm
    of={limiting.of}
    now={limitsOf(limiting.user)[limiting.of]}
    like={limiting.user.visitor ? "other visitors" : "everyone"}
    user={limiting.user}
    onclose={() => (limiting = undefined)}
    saved={load}
  />
{/if}

<style>
  .quiet {
    color: var(--mut);
  }
</style>
