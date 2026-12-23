<script lang="ts">
  import type { Allowances } from "../../protocol/Allowances";
  import type { JoinSettings } from "../../protocol/JoinSettings";
  import type { StopFrom } from "../../protocol/StopFrom";
  import type { UserInfo } from "../../protocol/UserInfo";
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import TextField from "../../ui/TextField.svelte";
  import { toast } from "../../ui/toasts.svelte";
  import * as api from "../api";
  import { desk } from "../desk.svelte";
  import { day, inADay, size, type Shared, words } from "../words";
  import ResetLink from "./ResetLink.svelte";

  const STOPPED: Record<StopFrom, { yes: string; no: string }> = {
    sharing: { yes: "cannot share anything privately now.", no: "can share privately again." },
    publishing: { yes: "cannot publish now.", no: "can publish again." },
  };

  type Props = {
    /** Whose account is open. */
    user?: UserInfo;
    /** For people of their kind. */
    limits: Allowances;
    /** What visitors may do. */
    visitors: JoinSettings | undefined;
    /** Opens the form for this user's limit. */
    limit: (of: Shared) => void;
    changed: () => void;
  };

  let { user = $bindable(), limits, visitors, limit, changed }: Props = $props();
  const id = $props.id();
  let removing = $state.raw<UserInfo>();
  let typed = $state("");
  let resetting = $state.raw<UserInfo>();

  const noAi = $derived(user?.visitor === true && !visitors?.shared_ai);
  const noPublishing = $derived(user?.visitor === true && !visitors?.publish);

  function theirs(of: Shared) {
    const { own, everyone } = limits[of];
    const set = own.find((one) => one.user === user?.id);
    return set
      ? `${inADay(set.daily, of)}, set for them alone`
      : `${inADay(everyone, of)}, like ${user?.visitor ? "other visitors" : "everyone"}`;
  }

  /** Closed first, because the question for proof is a dialog too. */
  async function run(work: (id: string) => Promise<void>, said: string) {
    const who = user ?? removing;
    user = removing = undefined;
    if (!who) return;
    try {
      if (await desk.call(async () => (await work(who.id), true))) toast(`${who.email} ${said}`);
    } catch (error) {
      toast(words(error));
    }
    changed();
  }

  const stop = (from: StopFrom, stopped: boolean) =>
    run((id) => api.stopUser({ id, from, stopped }), STOPPED[from][stopped ? "yes" : "no"]);

  function removeThem(event: Event) {
    event.preventDefault();
    void run(api.removeUser, "is removed.");
  }
</script>

<Dialog title={user?.email ?? ""} open={user !== undefined} onclose={() => (user = undefined)}>
  {#if user}
    <div class="inside">
      <p class="quiet">
        Joined {day(user.created_at)}.
        {#if user.shared_stories}
          Hosts {user.shared_stories === 1 ? "one story" : `${user.shared_stories} stories`} for several
          people, up to {size(user.shared_bytes)} in all. You cannot see which, or with whom.
        {/if}
      </p>
      <section>
        <h3>{user.visitor ? "Visitor" : "Member"}</h3>
        <p>
          {user.visitor
            ? "They have what you allow visitors under “Sign-up”. As a member they have what the people you invited have, also your shared AI."
            : "They have what the people you invited have. As a visitor they have only what you allow visitors under “Sign-up”. Nothing of theirs is deleted."}
        </p>
        <div>
          <Button
            look={user.visitor ? "main" : "plain"}
            onclick={() =>
              user?.visitor
                ? run((id) => api.setVisitor(id, false), "is a member now.")
                : run((id) => api.setVisitor(id, true), "is a visitor now.")}
            >{user.visitor ? "Make them a member" : "Make them a visitor"}</Button
          >
        </div>
      </section>
      <section>
        <h3>Shared AI</h3>
        {#if noAi}
          <p>They cannot use it, like other visitors.</p>
        {:else}
          <p>Text: {theirs("tokens")}.<br />Pictures: {theirs("pictures")}.</p>
          <div class="both">
            <Button onclick={() => limit("tokens")}>Change the text limit</Button>
            <Button onclick={() => limit("pictures")}>Change the picture limit</Button>
          </div>
        {/if}
      </section>
      <section>
        <h3>Sharing and publishing</h3>
        <p>
          {user.stopped_sharing ? "They cannot send private links or invite others to a story."
            : "They can send private links and invite others to their stories."}
          {user.stopped_publishing
            ? "They cannot publish in the library."
            : noPublishing
              ? "They cannot publish in the library, like other visitors."
            : "They can publish in the library."}
        </p>
        <div class="both">
          <Button onclick={() => stop("sharing", !user?.stopped_sharing)}
            >{user.stopped_sharing ? "Allow sharing" : "Stop sharing"}</Button
          >
          {#if user.stopped_publishing || !noPublishing}
            <Button onclick={() => stop("publishing", !user?.stopped_publishing)}
              >{user.stopped_publishing ? "Allow publishing" : "Stop publishing"}</Button
            >
          {/if}
        </div>
      </section>
      <section>
        <h3>{user.off ? "This account is switched off" : "Switch the account off"}</h3>
        <p>
          {user.off
            ? "They cannot sign in. Everything they had is still here, locked as before."
            : "They are signed out at once and cannot sign in until you switch it on again. Nothing is deleted."}
        </p>
        <div>
          <Button
            onclick={() =>
              user?.off
                ? run((id) => api.switchUser(id, false), "can sign in again.")
                : run((id) => api.switchUser(id, true), "is switched off.")}
            >{user.off ? "Switch on" : "Switch off"}</Button
          >
        </div>
      </section>
      <section>
        <h3>Forgot their password?</h3>
        <p>
          {user.off
            ? "Switch the account on first, then you can make them a link for a new password."
            : "You can make them a link for a new password, also without a mail server. Their stories stay locked until their recovery code, a passkey or the old password opens them."}
        </p>
        {#if !user.off}
          <div>
            <Button
              onclick={() => {
                resetting = user;
                user = undefined;
              }}>Make a link for a new password</Button
            >
          </div>
        {/if}
      </section>
      {#if user.authenticator}
        <section>
          <h3>Lost their authenticator?</h3>
          <p>
            Without the codes, their password alone signs them in. Do this only if you are sure that
            it is them who asks. They see a notice about it.
          </p>
          <div>
            <Button onclick={() => run(api.removeCodes, "signs in without a code now.")}
              >Take the codes away</Button
            >
          </div>
        </section>
      {/if}
      <section>
        <h3>Remove the account</h3>
        <p>
          This deletes it with every story in it. Only a backup of the server from before still holds
          them, locked as they were.
        </p>
        <div>
          <Button
            look="danger"
            onclick={() => {
              removing = user;
              typed = "";
              user = undefined;
            }}>Remove</Button
          >
        </div>
      </section>
    </div>
  {/if}
  {#snippet actions()}
    <Button onclick={() => (user = undefined)}>Close</Button>
  {/snippet}
</Dialog>

<Dialog
  title="Remove this account?"
  open={removing !== undefined}
  onclose={() => (removing = undefined)}
>
  <form {id} class="inside" onsubmit={removeThem}>
    <p>
      {removing?.email} loses every character, story and message, and what they published
      leaves the library. Reports about what they sent stay until you close them, and copies that others
      made stay with those people. A backup from before still holds the account, locked. If you only want them to stay out, switch the account off instead.
    </p>
    <TextField label="Type their email address to go on" autocomplete="off" bind:value={typed} />
  </form>
  {#snippet actions()}
    <Button onclick={() => (removing = undefined)}>Keep</Button>
    <Button
      look="danger"
      type="submit"
      form={id}
      disabled={typed.trim().toLowerCase() !== removing?.email.toLowerCase()}
      >Remove for good</Button
    >
  {/snippet}
</Dialog>

{#if resetting}
  <ResetLink user={resetting} onclose={() => (resetting = undefined)} />
{/if}

<style>
  .inside {
    display: grid;
    gap: 20px;
  }
  section {
    display: grid;
    gap: 8px;
  }
  .both {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
  }
  .quiet {
    color: var(--mut);
  }
</style>
