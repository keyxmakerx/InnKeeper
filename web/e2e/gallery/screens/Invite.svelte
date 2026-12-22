<script lang="ts">
  import AgesField from "../../../src/ui/AgesField.svelte";
  import Button from "../../../src/ui/Button.svelte";
  import Dialog from "../../../src/ui/Dialog.svelte";
  import Icon from "../../../src/ui/Icon.svelte";
  import { grown } from "../../../src/ui/library";
  import LinkTicket from "../../../src/ui/LinkTicket.svelte";
  import ModelTag from "../../../src/ui/ModelTag.svelte";
  import Notice from "../../../src/ui/Notice.svelte";
  import OptionCards from "../../../src/ui/OptionCards.svelte";
  import Panel from "../../../src/ui/Panel.svelte";
  import Players, { type Player } from "../../../src/ui/Players.svelte";
  import Portrait from "../../../src/ui/Portrait.svelte";
  import Segments from "../../../src/ui/Segments.svelte";
  import { toast } from "../../../src/ui/toasts.svelte.ts";
  import { faces, lantern } from "./data";
  import Code from "../../../src/ui/Code.svelte";
  import Switch from "../../../src/ui/Switch.svelte";
  import { admin, code, personas } from "./players";

  let sexual = $state<"no" | "yes" | "">("");
  let ages = $state([
    { ...faces.wren, id: "wren", name: "Wren", age: 41 as number | undefined },
    { ...faces.ivo, id: "ivo", name: "Ivo", age: 34 as number | undefined },
    { ...personas.dario, age: undefined as number | undefined },
  ]);
  const ready = $derived(sexual === "no" || (sexual === "yes" && ages.every(({ age }) => grown(age))));
  let links = $state(0);
  let stopped = $state(false);
  let asks = $state(true);
  let same = $state(false);
  let past = $state<"now" | "all">("now");
  let taking = $state<Player>();
  let players = $state<Player[]>([{ id: "robin", name: "Robin", persona: personas.dario, host: true, self: true, now: "here" }]);
  function letIn() {
    asks = false;
    players.push({ id: "juno", name: "Juno", persona: personas.tam, now: "here" });
    toast("Juno is in the story");
  }
</script>

<div class="page">
  <a class="back" href="#list"><Icon name="back" size={18} />{lantern.title}</a>
  <h1>Play it with others</h1>
  <p class="lead">You stay the host. The characters answer through your AI, and wait while you are away. Up to six people can join you, each with somebody of their own.</p>

  {#if asks}
    <Panel title="Somebody asks to join" icon="door">
      <div class="ask">
        <Portrait {...personas.tam} size="large" />
        <div>
          <p class="big">Somebody who calls themselves <b>Juno</b> would play <b>Tam</b></p>
          <p class="mut">{personas.tam.line}</p>
          <p class="gap">Ask Juno for their code, by phone or in person. Not in the same place where you sent the link.</p>
          <Code letters={code} />
          <Switch look="box" label="Juno told me the same code" bind:checked={same} />
          <div class="row"><Button look="main" disabled={!same} onclick={letIn}>Let Juno in</Button><Button onclick={() => { asks = false; toast("Not let in. The link is used up."); }}>Don’t</Button></div>
        </div>
      </div>
    </Panel>
  {/if}

  <Panel title="Who plays" icon="people">
    <Players label="Who plays" {players}>
      {#snippet action(one)}{#if !one.self}<Button small onclick={() => (taking = one)}>Take out</Button>{/if}{/snippet}
    </Players>
  </Panel>

  <Panel title="Invite somebody" line="One link for each person. It opens once and ends after 7 days." icon="mail">
    {#if !links}
      <h3>Is anything in this story sexual?</h3>
      <p class="mut">They are told before they join, and then everyone in it has to be 18 or older.</p>
      <Segments label="Is anything in this story sexual?" options={[{ value: "no", label: "No" }, { value: "yes", label: "Yes" }]} bind:value={sexual} />
      {#if sexual === "yes"}
        <div class="gap"><AgesField label="How old everyone is" people={ages} onchange={(id, age) => { for (const one of ages) if (one.id === id) one.age = age; }} /></div>
      {/if}
      <h3 class="gap">What do they see of the past?</h3>
      <OptionCards label="What do they see of the past?" options={[{ value: "now", label: "From here on", about: "With a few lines on what happened so far, which you read over first." }, { value: "all", label: "Everything", about: "All 212 messages. You see every one of them before it goes." }]} bind:value={past} />
      <div class="gap"><Button look="main" icon="add" disabled={!ready} onclick={() => (links = 1)}>Make a link</Button></div>
    {:else}
      <LinkTicket title={lantern.title} src={lantern.src} link="inn.example/#join=q7Vt…9fKe" ends="Ends on 29 December" {stopped}>
        <Button look="main" icon="copy" onclick={() => toast("Link copied")}>Copy link</Button><Button onclick={() => (stopped = true)}>Stop it</Button>
      </LinkTicket>
      <div class="gap"><Button icon="add" onclick={() => { stopped = false; toast("Another link, for somebody else"); }}>A link for somebody else</Button></div>
    {/if}
  </Panel>

  <Panel title="What they see" icon="eye">
    <ul class="sees">
      <li><Icon name="done" size={18} /><span>The story, the time and place, and the Ledger as their own person knows it</span></li>
      <li><Icon name="done" size={18} /><span>Scenes without their person are covered. A tap opens them</span></li>
      <li class="off"><Icon name="lock" size={18} /><span>The characters’ secrets, the narrator’s plans, all memories and your notes stay with you</span></li>
    </ul>
    <p class="reads">What they write is read by <ModelTag model="Harbour Large" who="The story" /> which you chose. They agree to it first.</p>
    <Notice>{admin}</Notice>
  </Panel>
</div>

<Dialog open={!!taking} title="Take {taking?.name} out?" onclose={() => (taking = undefined)}>
  <p>They can’t read or write anything new from this moment. What {taking?.persona.name} said stays in the story.</p>
  <p class="gap">They may have kept what they already read.</p>
  {#snippet actions()}<Button onclick={() => (taking = undefined)}>Cancel</Button><Button look="danger" onclick={() => { const name = taking?.name; players = players.filter((one) => one.id !== taking?.id); taking = undefined; toast(`${name} is out`); }}>Take {taking?.name} out</Button>{/snippet}
</Dialog>

<style>
  .back { display: flex; align-items: center; gap: 5px; width: fit-content; min-height: 44px; color: var(--ink); font-weight: 600; text-decoration: none; }
  .page { display: grid; gap: 18px; max-width: 760px; }
  .lead { max-width: 60ch; font-size: 17px; }
  h3 { font: 700 19px/1.3 var(--head); }
  .mut { color: var(--mut); font-size: 15px; }
  .big { font-size: 18px; }
  .gap { margin-top: 12px; }
  .ask { display: flex; gap: 18px; }
  .ask > div { flex: 1; min-width: 0; }
  .row { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 14px; }
  .sees { display: grid; gap: 9px; margin-bottom: 14px; }
  .sees li { display: flex; gap: 10px; }
  .sees :global(svg) { flex: none; margin-top: 3px; color: var(--ok); }
  .sees .off :global(svg) { color: var(--mut); }
  .reads { margin-bottom: 14px; }
</style>
