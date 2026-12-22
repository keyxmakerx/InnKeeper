<script lang="ts">
  import Draft from "../../../src/ui/Draft.svelte";
  import type { DraftField } from "../../../src/ui/draft";
  import { onMount, tick } from "svelte";
  import Button from "../../../src/ui/Button.svelte";
  import Icon from "../../../src/ui/Icon.svelte";
  import ModelTag from "../../../src/ui/ModelTag.svelte";
  import Portrait from "../../../src/ui/Portrait.svelte";
  import { faces } from "./data";
  import Everyone from "./Collection.svelte";
  import Helper from "../../../src/ui/Helper.svelte";
  import { toast } from "../../../src/ui/toasts.svelte.ts";

  type Bit =
    | { type: "you"; text: string }
    | { type: "it"; text: string }
    | { type: "found" }
    | { type: "ask"; choices: string[]; done?: boolean }
    | { type: "draft"; title: string; src?: string; fields: DraftField[] };

  let open = $state(true);
  let bits = $state<Bit[]>([]);
  let text = $state("");
  let step = $state(0);
  let busy = $state(false);
  let end: HTMLElement;
  // It is open from the start only in this preview.
  onMount(() => (document.activeElement as HTMLElement | null)?.blur());

  async function say(...more: Bit[]) {
    busy = true;
    await tick();
    end.scrollIntoView({ block: "end" });
    await new Promise((done) => setTimeout(done, 700));
    bits.push(...more);
    busy = false;
    await tick();
    // From the start of the answer, which can be longer than the panel.
    end.parentElement?.querySelectorAll(".it")[bits.filter((bit) => bit.type === "it").length - 1]?.scrollIntoView({ block: "start" });
  }
  function start(what: "find" | "make" | "change") {
    if (what === "find") {
      bits = [{ type: "you", text: "Who was the woman with the lighthouse?" }];
      say({ type: "it", text: "I think you mean Imani Vale. She is in two of your stories." }, { type: "found" });
    } else if (what === "make") {
      bits = [{ type: "you", text: "Help me make a new character" }];
      step = 1;
      say({ type: "it", text: "Gladly. Who are they to the story? One sentence is enough." }, { type: "ask", choices: ["A rival", "Someone with a secret", "An old friend", "Surprise me"] });
    } else {
      bits = [{ type: "you", text: "Make Ivo’s appearance shorter" }];
      say({ type: "it", text: "Here it is, half as long. Nothing changes until you keep it." }, { type: "draft", title: "Ivo Marsh", src: faces.ivo.src, fields: [{ id: "Appearance", name: "Appearance", before: "Tall and very still, with pale eyes, silver at the temples, a black waistcoat that is always buttoned, and hands that are always cold to the touch, even beside the fire.", text: "Tall and very still. Pale eyes, black waistcoat, hands cold even beside the fire." }] });
    }
  }
  function answer(said: string) {
    const last = bits.findLast((bit) => bit.type === "ask");
    if (last?.type === "ask") last.done = true;
    bits.push({ type: "you", text: said });
    text = "";
    if (step === 1) {
      step = 2;
      say({ type: "it", text: "Good. And what do people notice first?" }, { type: "ask", choices: ["Their voice", "What they wear", "What they do not say"] });
    } else {
      step = 0;
      say(
        { type: "it", text: "Then this is who I have. Keep what fits. You can add more questions or stop here." },
        { type: "draft", title: "Sister Odile", fields: [
          { id: "In one line", name: "In one line", text: "Brings bread to the inn every morning, and leaves with letters.", reader: "Everyone in the scene" },
          { id: "Appearance", name: "Appearance", text: "Fifty, broad-shouldered, flour on a grey habit. A key ring that never rattles.", reader: "Everyone in the scene" },
          { id: "How they talk", name: "How they talk", text: "Kindly, in short sentences. Changes the subject by offering food.", reader: "Sister Odile and the narrator" },
          { id: "What they hide", name: "What they hide", text: "She reads every letter before she carries it.", reader: "The narrator" },
        ] },
      );
    }
  }
</script>

<Everyone />

<Helper title="Keeper" bind:open>
  <div class="talk">
    {#if !bits.length}
      <p class="hello">I can find things, explain how something works, and write drafts with you. Nothing changes until you keep it.</p>
      <div class="starts">
        <button type="button" onclick={() => start("make")}><Icon name="person" />Make a character with me</button>
        <button type="button" onclick={() => start("find")}><Icon name="search" />Find someone or something</button>
        <button type="button" onclick={() => start("change")}><Icon name="edit" />Rewrite one section</button>
        <button type="button" onclick={() => toast("It would explain memory here")}><Icon name="info" />How does memory work?</button>
      </div>
    {/if}
    {#each bits as bit, index (index)}
      {#if bit.type === "you"}<p class="you">{bit.text}</p>
      {:else if bit.type === "it"}<p class="it">{bit.text}</p>
      {:else if bit.type === "found"}
        <a class="found" href="#assistant"><Portrait {...faces.keeper} /><span><b>Imani Vale</b><small>Keeps the light at Carrow Point. In Slack Tide and The City Under Carrow.</small></span><Icon name="next" /></a>
      {:else if bit.type === "ask" && !bit.done}
        <div class="choices">{#each bit.choices as choice (choice)}<Button small onclick={() => answer(choice)}>{choice}</Button>{/each}</div>
      {:else if bit.type === "draft"}
        <Draft title={bit.title} src={bit.src} fields={bit.fields} onchange={(field) => {
          bit.fields = bit.fields.map((one) => (one.id === field.id ? field : one));
          if (bit.fields.every((one) => one.state)) toast(bit.fields.some((one) => one.state === "kept") ? `${bit.title} is in your collection` : "Nothing was changed");
        }}>
          {#snippet foot()}{#if bit.fields.some((one) => one.state === "kept")}<a href="#assistant">Open {bit.title}</a>{:else}Goes into your collection{/if}{/snippet}
        </Draft>
      {/if}
    {/each}
    {#if busy}<p class="busy" role="status">Keeper is thinking</p>{/if}
    <span bind:this={end}></span>
  </div>
  {#snippet foot()}
    <form onsubmit={(event) => { event.preventDefault(); if (text.trim()) { if (step) answer(text); else { bits.push({ type: "you", text }); text = ""; say({ type: "it", text: "In this preview I only know the examples. Start again to see another one." }); } } }}>
      <input class="control" aria-label="Ask Keeper" placeholder="Ask, or tell me what to write" bind:value={text} />
      <button class="go" type="submit" aria-label="Send"><Icon name="send" /></button>
    </form>
    <p class="reader"><ModelTag model="Lantern 12B" who="Keeper" onclick={() => toast("Choose which AI answers")} /><span>on this computer</span>
      {#if bits.length}<button type="button" onclick={() => { bits = []; step = 0; }}>Start again</button>{/if}</p>
  {/snippet}
</Helper>

<style>
  .talk { display: grid; gap: 14px; }
  .hello { font-size: 17px; }
  .starts { display: grid; gap: 8px; }
  .starts button { display: flex; align-items: center; gap: 12px; min-height: 50px; padding: 0 14px; background: var(--knob); box-shadow: var(--low); border-radius: var(--r); font-weight: 600; text-align: left; }
  .starts button:hover { background: var(--soft); }
  .starts :global(svg) { color: var(--mut); }
  .you { justify-self: end; max-width: 84%; padding: 9px 14px; border-radius: 12px 12px 3px; background: var(--yours); color: var(--onyours); }
  .found { display: flex; align-items: center; gap: 12px; padding: 10px; border-radius: var(--r); background: var(--panel); color: inherit; text-decoration: none; }
  .found span { flex: 1; }
  .found small { display: block; color: var(--mut); font-size: 14px; }
  .found b { font: 700 18px/1.2 var(--head); }
  .choices { display: flex; flex-wrap: wrap; gap: 8px; }
  .busy { color: var(--mut); font-style: italic; }
  form { display: flex; gap: 8px; }
  .go { display: grid; flex: none; place-items: center; width: 46px; border-radius: var(--r); background: var(--acc); color: var(--onacc); }
  .reader { display: flex; align-items: center; gap: 8px; margin-top: 6px; color: var(--mut); font-size: 14px; }
  .reader button { min-height: 36px; margin-left: auto; text-decoration: underline; }
</style>
