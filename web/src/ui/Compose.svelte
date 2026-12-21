<script lang="ts">
  import { MediaQuery } from "svelte/reactivity";
  import Icon from "./Icon.svelte";
  import IconButton from "./IconButton.svelte";

  type Props = {
    text: string;
    onsend: () => void;
    /** A reply is arriving. The send button stops it instead. */
    onstop?: () => void;
    /** Opens the assistant. */
    onhelper?: () => void;
    /** What the assistant is called. */
    helper?: string;
    /** Out of character: about the story and not part of it. */
    aside: boolean;
    /** Whether everyone in the scene reads it, or only who answers. */
    everyone: boolean;
    /** Who answers next. Empty while anyone may. */
    next?: string;
    /** Who would answer something out of character. */
    reader: string;
    /** Lets anyone answer again. */
    onanyone: () => void;
  };

  let {
    text = $bindable(),
    onsend,
    onstop,
    onhelper,
    helper = "the assistant",
    aside = $bindable(),
    everyone = $bindable(),
    next,
    reader,
    onanyone,
  }: Props = $props();

  // With a keyboard on screen, Enter is for a new line.
  const typing = new MediaQuery("(hover: hover) and (pointer: fine)");
  let box: HTMLTextAreaElement;

  function send() {
    if (onstop || !text.trim()) return;
    onsend();
    box.focus();
  }
</script>

<form
  class={{ aside }}
  onsubmit={(event) => {
    event.preventDefault();
    send();
  }}
>
  <p class="about" role="status">
    {#if aside}
      <Icon name="stories" size={15} />
      Not part of the story. {everyone ? "Everyone in the scene reads it." : `Only ${reader} reads it.`}
    {:else if next}{next} answers next.{/if}
  </p>
  {#if aside}
    <button type="button" class="switch" onclick={() => (everyone = !everyone)}>
      {everyone ? `Only ${reader}` : "Let everyone read it"}
    </button>
  {:else if next}
    <button type="button" class="switch" onclick={onanyone}>Anyone</button>
  {/if}
  <div class="box">
    {#if onhelper}
      <span class="lamp"><IconButton icon="lamp" label="Ask {helper}" onclick={onhelper} /></span>
    {/if}
    <textarea
      bind:this={box}
      bind:value={text}
      rows="1"
      aria-label={aside ? "Your message, out of character" : "Your message"}
      placeholder={aside ? "Say it as yourself" : "What do you do?"}
      onkeydown={(event) => {
        if (event.key !== "Enter" || event.shiftKey || event.isComposing || !typing.current) return;
        event.preventDefault();
        send();
      }}
    ></textarea>
    <button
      type="button"
      class="ooc"
      aria-pressed={aside}
      aria-label="OOC, out of character"
      title="Out of character"
      onclick={() => {
        aside = !aside;
        box.focus();
      }}
    >
      {#if aside}<Icon name="done" size={13} />{/if}OOC
    </button>
    {#if onstop}
      <button type="button" class="go" aria-label="Stop writing" onclick={onstop}>
        <Icon name="stop" />
      </button>
    {:else}
      <button type="submit" class="go" aria-label="Send" aria-disabled={!text.trim()}>
        <Icon name="send" />
      </button>
    {/if}
  </div>
</form>

<style>
  form {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0 8px;
  }
  .about {
    display: flex;
    align-items: center;
    gap: 7px;
    color: var(--about, var(--mut));
    font-size: 14px;
  }
  .about:empty {
    display: none;
  }
  .switch {
    min-height: 32px;
    color: var(--about, var(--acc));
    font-size: 14px;
    font-weight: 600;
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .box {
    display: flex;
    flex: 1 0 100%;
    align-items: flex-end;
    gap: 4px;
    min-width: 0;
    padding: 4px;
    border: 1.5px solid var(--edge);
    border-radius: 9px;
    background: var(--glass);
  }
  .box:has(textarea:focus) {
    border-color: var(--acc);
    outline: 1.5px solid var(--acc);
  }
  .aside .box {
    border-style: dashed;
  }
  .aside .box:has(textarea:focus) {
    outline: 0;
  }
  .lamp :global(button) {
    width: 44px;
    height: 44px;
    color: var(--gold);
  }
  textarea {
    field-sizing: content;
    flex: 1;
    min-width: 0;
    min-height: 44px;
    max-height: 34dvh;
    padding: 10px 4px;
    border: 0;
    outline: 0;
    background: none;
    resize: none;
  }
  .ooc {
    display: inline-flex;
    flex: none;
    align-items: center;
    align-self: center;
    gap: 4px;
    min-height: 32px;
    margin: 0 6px 0 4px;
    padding: 0 9px;
    border: 1.5px solid var(--edge);
    border-radius: var(--r);
    color: var(--mut);
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.06em;
  }
  .ooc:hover {
    background: var(--soft);
    color: var(--ink);
  }
  .ooc[aria-pressed="true"] {
    border-color: var(--ink);
    background: var(--ink);
    color: var(--bg);
  }
  .go {
    display: grid;
    flex: none;
    place-items: center;
    width: 46px;
    height: 44px;
    border-radius: 5px;
    background: var(--acc);
    color: var(--onacc);
  }
  .go:hover {
    background: color-mix(in srgb, var(--acc) 88%, var(--ink));
  }
  @media (max-width: 640px) {
    .ooc,
    .switch {
      min-height: 44px;
    }
    .ooc {
      margin: 0 4px 0 0;
    }
  }
</style>
