<script lang="ts">
  import ModelTag from "./ModelTag.svelte";
  import Portrait from "./Portrait.svelte";
  import type { Accent } from "./theme";

  type Props = {
    name: string;
    /** One line that sums them up. */
    line?: string;
    src?: string;
    accent?: Accent;
    href?: string;
    onclick?: () => void;
    /** The model they run on, wherever that is known. */
    model?: string;
    onmodel?: () => void;
  };

  let { name, line, src, accent, href, onclick, model, onmodel }: Props = $props();
</script>

<div class="card">
  <svelte:element
    this={href === undefined ? "button" : "a"}
    class="door"
    {href}
    type={href === undefined ? "button" : undefined}
    role={href === undefined ? undefined : "link"}
    {onclick}
  >
    <Portrait {name} {src} {accent} size="full" />
    <span class="name">{name}</span>
    {#if line}<span class="line">{line}</span>{/if}
  </svelte:element>
  {#if model}<ModelTag {model} who={name} onclick={onmodel} />{/if}
</div>

<style>
  .card {
    min-width: 0;
  }
  .door {
    display: block;
    width: 100%;
    border-radius: 80px 80px 10px 10px;
    color: inherit;
    text-align: left;
    text-decoration: none;
  }
  .name,
  .line {
    display: block;
    overflow-wrap: anywhere;
  }
  .name {
    margin-top: 8px;
    font: 700 18px/1.12 var(--head);
  }
  .door :global(img) {
    transition: filter 0.3s;
  }
  .door:hover :global(img) {
    filter: brightness(1.1) saturate(1.06);
  }
  .door:hover .name {
    text-decoration: underline 1px;
    text-underline-offset: 3px;
  }
  .line {
    display: -webkit-box;
    overflow: hidden;
    margin-top: 2px;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    color: var(--mut);
    font-size: 14px;
    line-height: 1.3;
  }
</style>
