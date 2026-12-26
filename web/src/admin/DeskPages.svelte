<script lang="ts">
  import { MediaQuery } from "svelte/reactivity";
  import type { AdminAccount } from "../protocol/AdminAccount";
  import Button from "../ui/Button.svelte";
  import Notice from "../ui/Notice.svelte";
  import SourceLink from "../ui/SourceLink.svelte";
  import Toasts from "../ui/Toasts.svelte";
  import { toast } from "../ui/toasts.svelte";
  import Brand from "../ui/Brand.svelte";
  import Frame from "../ui/Frame.svelte";
  import Icon from "../ui/Icon.svelte";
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
    { id: "services", label: "AI services", icon: "computer", href: "#services", part: Services },
    { id: "reports", label: "Reports", icon: "eye", href: "#reports", part: Reports },
    { id: "backups", label: "Backups", icon: "box", href: "#backups", part: Backups },
    { id: "email", label: "Email", icon: "mail", href: "#email", part: Email },
    { id: "admins", label: "Admins", icon: "shield", href: "#admins", part: Admins },
  ] as const;
  const current = $derived(pages.find(({ id }) => id === page) ?? pages[0]);

  /** On a phone the row under the thumb has room for five. The seldom ones stand at the top. */
  const phone = new MediaQuery("max-width: 640px");
  const ROOM = 5;

  let top: HTMLElement;
  $effect(() => {
    void current;
    top.scrollIntoView({ block: "end" });
  });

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

<Frame note="Admin" items={phone.current ? pages.slice(0, ROOM) : pages} current={current.id}>
  <div class="top" bind:this={top}>
    {#if phone.current}
      <Brand note="Admin" />
      <nav aria-label="More">
        {#each pages.slice(ROOM) as { id, label, icon, href } (id)}
          <a {href} aria-current={id === current.id ? "page" : undefined}><Icon name={icon} size={18} />{label}</a>
        {/each}
      </nav>
    {/if}
  </div>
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
</Frame>
<Confirm />
<Toasts />

<style>
  .top {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0 12px;
  }
  .top:has(nav) {
    margin-bottom: 14px;
  }
  .top nav {
    display: flex;
    gap: 16px;
  }
  .top a {
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: 44px;
    color: var(--mut);
    font: 600 var(--label-size) / 1.2 var(--knob-font);
    text-decoration: none;
  }
  .top a[aria-current] {
    color: var(--acc);
  }
  .page {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 26px;
    max-width: 1060px;
  }
  .page > :global(:not(.cols, footer)) {
    max-width: 720px;
  }
  /* Two beside each other where there is room, one below the other where there is not. */
  .page :global(.cols),
  .page :global(.cols > div) {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    align-items: start;
    gap: 34px 48px;
  }
  @media (min-width: 1060px) {
    .page :global(.cols) {
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    }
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
