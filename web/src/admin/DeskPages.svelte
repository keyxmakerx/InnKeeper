<script lang="ts">
  import type { AdminAccount } from "../protocol/AdminAccount";
  import Button from "../ui/Button.svelte";
  import Notice from "../ui/Notice.svelte";
  import SourceLink from "../ui/SourceLink.svelte";
  import Toasts from "../ui/Toasts.svelte";
  import { toast } from "../ui/toasts.svelte";
  import TopFrame from "../ui/TopFrame.svelte";
  import Admins from "./admins/Admins.svelte";
  import * as api from "./api";
  import Backups from "./backups/Backups.svelte";
  import Confirm from "./Confirm.svelte";
  import { desk } from "./desk.svelte";
  import Joining from "./joining/Joining.svelte";
  import Email from "./mail/Email.svelte";
  import People from "./people/People.svelte";
  import Reports from "./reports/Reports.svelte";
  import Services from "./services/Services.svelte";
  import { day, NOTICES, words } from "./words";

  let { account, page }: { account: AdminAccount; page: string } = $props();

  const pages = [
    { id: "people", label: "People", icon: "people", href: "#people", part: People },
    { id: "sign-up", label: "Sign-up", icon: "door", href: "#sign-up", part: Joining },
    { id: "reports", label: "Reports", icon: "eye", href: "#reports", part: Reports },
    { id: "services", label: "AI services", icon: "key", href: "#services", part: Services },
    { id: "email", label: "Email", icon: "mail", href: "#email", part: Email },
    { id: "backups", label: "Backups", icon: "box", href: "#backups", part: Backups },
    { id: "admins", label: "Admins", icon: "shield", href: "#admins", part: Admins },
  ] as const;
  const current = $derived(pages.find(({ id }) => id === page) ?? pages[0]);

  async function read() {
    const last = account.notices.at(-1);
    if (!last) return;
    try {
      await desk.call(() => api.noticesRead(last.id));
      desk.enter({ ...account, notices: [] });
    } catch (error) {
      toast(words(error));
    }
  }

  async function leave() {
    try {
      await desk.leave();
    } catch (error) {
      toast(words(error));
    }
  }
</script>

<svelte:head><title>{current.label} · InnKeeper admin</title></svelte:head>

<TopFrame note="Admin" items={pages} current={current.id}>
  <div class="page">
    {#if account.notices.length}
      <Notice look="warning" title="While you were away">
        <ul>
          {#each account.notices as { id, kind, at } (id)}
            <li>{day(at)}: {NOTICES[kind]}</li>
          {/each}
        </ul>
        <Button small onclick={read}>Got it</Button>
      </Notice>
    {/if}
    <current.part />
    <footer>
      <span>Signed in as {account.email}</span>
      <Button small icon="leave" onclick={leave}>Sign out</Button>
      <SourceLink />
    </footer>
  </div>
</TopFrame>
<Confirm />
<Toasts />

<style>
  .page {
    display: grid;
    gap: 28px;
    max-width: 780px;
    margin: 0 auto;
  }
  ul {
    display: grid;
    gap: 6px;
    margin-bottom: 10px;
  }
  footer {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 16px;
    padding-top: 18px;
    border-top: 1px solid var(--line);
    border-image: var(--rule) 1;
    color: var(--mut);
  }
</style>
