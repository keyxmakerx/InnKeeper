<script lang="ts">
  import { onMount } from "svelte";
  import type { Allowances } from "../../protocol/Allowances";
  import type { Joining } from "../../protocol/Joining";
  import type { InviteInfo } from "../../protocol/InviteInfo";
  import type { UserInfo } from "../../protocol/UserInfo";
  import Button from "../../ui/Button.svelte";
  import Part from "../Part.svelte";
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
  <div><Button look="main" icon="add" onclick={() => (inviting = true)}>Invite someone</Button></div>
  <Part title="Invites">
    {#if invites.length}
      <Rows label="Open invites" icon="mail" items={invites}>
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
  </Part>

  <Part title={`Who has joined${users.length ? ` (${users.length})` : ""}`}>
    {#if users.length}
      {#if users.length > 8}<SearchField label="Search by email" bind:value={search} />{/if}
      <Rows label="People" icon="person" items={found} verb="Manage" onopen={(user) => (managing = user)}>
        {#snippet row(user)}
          <span>{user.email}</span>
          <span class="when">
            {user.visitor ? "Visitor" : "Member"}. {user.off ? "Switched off" : `Joined ${day(user.created_at)}`}
          </span>
        {/snippet}
      </Rows>
      {#if !found.length}<p class="quiet">Nobody has an address like that.</p>{/if}
      <Notice>You see who has an account and nothing about what they write.</Notice>
    {:else}
      <p class="quiet">
        Nobody has joined yet. This admin account is only for these pages, so to play yourself, make
        an invite and open its link.
      </p>
    {/if}
  </Part>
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
