<script lang="ts">
  import { onMount } from "svelte";
  import { MediaQuery } from "svelte/reactivity";
  import Icon from "./Icon.svelte";

  type Props = {
    text: string;
    /** Nothing can be sent right now. What is typed stays. */
    busy?: boolean;
    onsend: () => void;
  };

  let { text = $bindable(), busy = false, onsend }: Props = $props();

  // With a keyboard on screen, Enter is for a new line.
  const typing = new MediaQuery("(hover: hover) and (pointer: fine)");
  let box: HTMLTextAreaElement;
  // On a phone this would bring up the keyboard.
  onMount(() => {
    if (typing.current) box.focus();
  });

  function send() {
    if (busy || !text.trim()) return;
    onsend();
    box.focus();
  }
</script>

<!-- Where one talks about the story. Dashed, so that nobody takes it for the box of the story. -->
<form
  onsubmit={(event) => {
    event.preventDefault();
    send();
  }}
>
  <textarea
    autocomplete="off"
    bind:this={box}
    bind:value={text}
    rows="1"
    aria-label="Your message about the story"
    placeholder="Ask or wish for something"
    onkeydown={(event) => {
      if (event.key !== "Enter" || event.shiftKey || event.isComposing || !typing.current) return;
      event.preventDefault();
      send();
    }}
  ></textarea>
  <button type="submit" class={{ ready: text.trim() && !busy }} aria-label="Send" aria-disabled={busy || !text.trim()}>
    <Icon name="send" />
  </button>
</form>

<style>
  form {
    display: flex;
    align-items: flex-end;
    padding-right: 5px;
    border-radius: min(var(--r-big), 20px);
    outline: 1.5px dashed var(--acc);
    outline-offset: -2px;
    background: var(--soft);
  }
  form:has(textarea:focus-visible) {
    outline-width: 2.5px;
  }
  textarea {
    field-sizing: content;
    flex: 1;
    min-width: 0;
    min-height: 48px;
    max-height: 26dvh;
    padding: 13px 8px 12px 16px;
    border: 0;
    outline: 0;
    background: none;
    resize: none;
  }
  button {
    display: grid;
    flex: none;
    place-items: center;
    width: 44px;
    height: 44px;
    margin: 2px 0;
    border-radius: var(--r-round);
  }
  .ready {
    background: var(--fill);
    color: var(--onfill);
  }
</style>
