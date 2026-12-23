<script lang="ts">
  import Button from "./Button.svelte";
  import Dialog from "./Dialog.svelte";
  import Icon from "./Icon.svelte";
  import TextField from "./TextField.svelte";

  type Props = {
    /** In the story's own words, such as "Day 3, past midnight". */
    time: string;
    place: string;
    /** Lets people correct it. */
    onchange?: (stamp: { time: string; place: string }) => void;
    /** Opens `Here`. The place then has a tap of its own, and `Here` is where it is corrected. */
    onplace?: () => void;
  };

  let { time, place, onchange, onplace }: Props = $props();

  let open = $state(false);
  let draft = $state({ time: "", place: "" });

  function edit() {
    draft = { time, place };
    open = true;
  }

  function save(event: SubmitEvent) {
    event.preventDefault();
    onchange?.({ time: draft.time.trim(), place: draft.place.trim() });
    open = false;
  }
</script>

<!-- When and where the story is, over the scene. The story keeps it either way:
     whether it is shown is a setting, and the caller leaves this out when not. -->
{#snippet words()}
  <Icon name="hourglass" size={15} />
  {#if time}<span><span class="unseen">Time: </span>{time}</span>{/if}
  {#if time && place}<span class="dot"></span>{/if}
  {#if place}<span><span class="unseen">Place: </span>{place}</span>{/if}
  {#if !time && !place}Say when and where this is{/if}
{/snippet}

{#if onplace && place}
  <div class="two">
    <button type="button" class="stamp" title="Change the time and place" disabled={!onchange} onclick={edit}><Icon name="hourglass" size={15} /><span><span class="unseen">Time: </span>{time || "When is this?"}</span></button>
    <button type="button" class="stamp" aria-haspopup="dialog" title="Who is here, and where you can go" onclick={onplace}><Icon name="place" size={15} /><span><span class="unseen">Place: </span>{place}</span><Icon name="down" size={12} /></button>
  </div>
{:else if onchange}
  <button type="button" class="stamp" title="Change the time and place" onclick={edit}>
    {@render words()}
  </button>
{:else if time || place}
  <p class="stamp">{@render words()}</p>
{/if}
{#if onchange}
  <Dialog title="Time and place" bind:open>
    <form id="stamp" onsubmit={save}>
      <TextField label="Time" placeholder="Day 3, past midnight" bind:value={draft.time} />
      <TextField label="Place" placeholder="The common room" bind:value={draft.place} />
      <p>Every character’s AI is told this. The story moves it on by itself.</p>
    </form>
    {#snippet actions()}
      <Button onclick={() => (open = false)}>Cancel</Button>
      <Button look="main" type="submit" form="stamp">Change</Button>
    {/snippet}
  </Dialog>
{/if}

<style>
  .two {
    display: flex;
    gap: 6px;
    max-width: 100%;
  }
  .stamp {
    position: relative;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0 7px;
    max-width: 100%;
    min-height: 30px;
    color: #ffe3b3;
    font-size: 14px;
    font-weight: 600;
    text-align: left;
    text-shadow: 0 1px 4px #000;
  }
  button:hover {
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .stamp > span {
    position: relative;
  }
  .dot {
    width: 4px;
    height: 4px;
    border-radius: 50%;
    background: currentColor;
  }
  /* Next to each other each stays on one line, and what is too long is cut. */
  .two .stamp {
    flex-wrap: nowrap;
    min-width: 0;
  }
  .two span:not(.unseen) {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .two :global(svg) {
    flex: none;
  }
  form {
    display: grid;
    gap: 16px;
  }
  form p {
    color: var(--mut);
    font-size: 14px;
  }
  @media (max-width: 640px) {
    button {
      min-height: 44px;
    }
    /* Where the story is says more than when. */
    .two .stamp:first-child {
      flex-shrink: 4;
    }
  }
</style>
