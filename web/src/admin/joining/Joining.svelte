<script lang="ts">
  import { onMount } from "svelte";
  import type { Allowances } from "../../protocol/Allowances";
  import type { JoinSettings } from "../../protocol/JoinSettings";
  import type { Joining } from "../../protocol/Joining";
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Part from "../Part.svelte";
  import Switch from "../../ui/Switch.svelte";
  import { toast } from "../../ui/toasts.svelte";
  import * as api from "../api";
  import { desk } from "../desk.svelte";
  import { Sending } from "../form.svelte";
  import AllowanceForm from "../people/AllowanceForm.svelte";
  import { inADay, type Shared } from "../words";
  import Visitors from "./Visitors.svelte";

  let joining = $state.raw<Joining>();
  let limits = $state.raw<Allowances>();
  let limiting = $state.raw<Shared>();
  let open = $state(false);
  const loading = new Sending();
  const switching = new Sending({ conflict: "Set up email first. Without it no link reaches anybody." });
  const full = $derived(joining && joining.visitors >= joining.settings.places);

  async function read() {
    const found = await desk.call(() => Promise.all([api.joining(), api.allowances()]));
    if (!found) return;
    [joining, limits] = found;
    open = joining.settings.open;
  }
  const load = () => loading.run(undefined, read);
  onMount(load);

  /** False if the person thinks better of it when asked for proof. */
  async function save(change: Partial<JoinSettings>): Promise<boolean> {
    const done = await desk.call(async () => {
      // Another admin may have closed the sign-up since this page was opened.
      const { settings } = await api.joining();
      await api.saveJoining({ ...settings, ...change });
      return true;
    });
    await read();
    return done === true;
  }

  async function turn() {
    const wanted = open;
    await switching.run(undefined, async () => {
      if (!(await save({ open: wanted }))) return;
      toast(wanted ? "Anyone can sign up now." : "People join only with an invite now.");
    });
    // It shows what is so, also after a refusal.
    open = joining?.settings.open ?? false;
  }
</script>

<h1>Sign-up</h1>
{#if loading.problem}
  <Notice look="problem">{loading.problem}</Notice>
  <p><Button icon="retry" onclick={load}>Try again</Button></p>
{:else if !joining || !limits}
  <p>Opening…</p>
{:else}
  <div class="cols">
    <div>
      <Part title="Who can join">
        {#if switching.problem}<Notice look="problem">{switching.problem}</Notice>{/if}
        <Switch
          label="Anyone can sign up"
          hint="Off, people join only with an invite from you."
          disabled={switching.busy || (!joining.sends_email && !open)}
          bind:checked={open}
          onchange={turn}
        />
        {#if !joining.sends_email}
          <Notice look="warning" title={joining.settings.open ? "Nobody can sign up right now" : "Set up email first"}>
            <p>
              Whoever signs up gets a link by email, which shows that the address is theirs. Your server
              can't send email yet.
            </p>
            <p><Button small icon="mail" href="#email">Set up email</Button></p>
          </Notice>
        {/if}
        <p>
          When this is on, the sign-in page has “Make an account”. Those people are your visitors, and what
          they may use stands under “Visitors”. They can look around the library, also at what your members published
          before. If you switch it off later, the visitors who are here stay.
        </p>
        {#if joining.settings.open || joining.visitors}
          <p>
            <b>{joining.visitors} of {joining.settings.places}</b> places for visitors are taken.
            {#if full && joining.settings.open}Nobody else can sign up until there is room.{/if}
          </p>
        {/if}
      </Part>

      <Part title="Members" line="People you invited, and visitors you made members.">
        <p>
          What each of them can use of your shared AI: {inADay(limits.tokens.everyone, "tokens")} for text,
          and {inADay(limits.pictures.everyone, "pictures")} for pictures. It starts again at midnight UTC.
          Services of their own do not count.
        </p>
        <div class="both">
          <Button onclick={() => (limiting = "tokens")}>Change the text limit</Button>
          <Button onclick={() => (limiting = "pictures")}>Change the picture limit</Button>
        </div>
      </Part>

    </div>
    <Part title="Visitors" line="People who signed up without an invite.">
      <Visitors settings={joining.settings} {save} />
      <p class="quiet">
        To give one of them what members have, open them under <a href="#people">People</a>.
      </p>
    </Part>
  </div>
  {#if limiting}
    <AllowanceForm of={limiting} now={limits[limiting]} onclose={() => (limiting = undefined)} saved={load} />
  {/if}
{/if}

<style>
  .both {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
  }
  .quiet {
    color: var(--mut);
  }
</style>
