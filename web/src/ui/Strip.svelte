<script lang="ts">
  import Icon from "./Icon.svelte";

  type Props = { title: string; line: string; src?: string; href: string };

  let { title, line, src, href }: Props = $props();
</script>

<!-- Above the navigation on a phone: one tap back to the story somebody is in. -->
<a {href}>
  <span class={["picture", { unlit: !src }]}>{#if src}<img {src} alt="" />{/if}</span>
  <span class="words"><b>{title}</b><span class="line">{line}</span></span>
  <span class="go"><Icon name="play" size={22} /></span>
</a>

<style>
  a {
    display: grid;
    grid-template-columns: var(--strip-high) minmax(0, 1fr) var(--strip-high);
    gap: 11px;
    align-items: center;
    height: var(--strip-high);
    margin: var(--strip-out);
    overflow: hidden;
    border-radius: var(--r-pic);
    background: var(--strip);
    color: var(--onstrip);
    line-height: 1.25;
    text-decoration: none;
  }
  a:focus-visible {
    outline: 2px solid var(--onstrip);
    outline-offset: -4px;
  }
  a:active .words,
  a:active .go {
    opacity: 0.7;
  }
  .picture,
  img {
    width: 100%;
    height: 100%;
  }
  b,
  .line {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  b {
    font: 600 var(--label-size) / 1.2 var(--knob-font);
  }
  .line {
    font-size: 13px;
  }
  .go {
    display: grid;
    place-items: center;
    height: 100%;
    background: var(--strip-go);
    color: var(--onstrip-go);
  }
</style>
