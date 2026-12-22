<script lang="ts">
  import Icon from "../../../src/ui/Icon.svelte";
  import type { LeftPart, SentPart } from "../../../src/ui/sent";
  import WillBeSent from "../../../src/ui/WillBeSent.svelte";

  const parts: SentPart[] = [
    { id: "rules", name: "How to play", from: "The app, and your own instructions", tokens: 420, text: "Everyone in this story is an adult. Write only as Wren. Never decide what Mara does." },
    { id: "wren", name: "Wren", from: "4 sections that she may read", tokens: 610, text: "Copper hair that has never once stayed pinned. Dry and gentle. Asks questions she knows the answers to." },
    { id: "others", name: "Who else is here", from: "Mara, Ivo and Tam, as others see them", tokens: 380, text: "Ivo Marsh: Guest of the upper floor. Never seen eating." },
    { id: "lore", name: "Places and things", from: "The Lantern Inn, The Brass Key", tokens: 240, text: "The Brass Key: Opens a room that is not on the plan." },
    { id: "memory", name: "What she remembers", from: "5 of 9 memories", tokens: 510, text: "Tam’s left hand is cut. He says it was the cellar window." },
    { id: "ledger", name: "The Ledger", from: "What everyone does and wears now", tokens: 190, text: "Wren holds the ledger out to Mara. Ivo’s shirt is open at the collar." },
    { id: "talk", name: "The last 58 messages", from: "Without the 2 you hid", tokens: 5240, text: "“And you,” says Ivo, without turning around." },
  ];
  const left: LeftPart[] = [
    { id: "a", name: "What Ivo hides", why: "Only Ivo and the narrator may read it" },
    { id: "b", name: "The Lamplighters", why: "Nobody mentioned them lately" },
    { id: "c", name: "2 hidden messages", why: "You hid them" },
    { id: "d", name: "The first 154 messages", why: "No room. What matters in them is remembered" },
  ];
</script>

<div>
  <a href="#list"><Icon name="back" size={18} />Back to the story</a>
  <h1>What will be sent</h1>
  <p class="lead">For the next reply. Nothing else leaves this page.</p>
  <WillBeSent who="Wren" model="Lantern 12B" reader="on this computer" {parts} {left} room={16_000} />
</div>

<style>
  div { max-width: 700px; }
  a { display: inline-flex; align-items: center; gap: 6px; min-height: 44px; color: var(--ink); font-weight: 600; text-decoration: none; }
  .lead { margin: 8px 0 18px; color: var(--mut); }
</style>
