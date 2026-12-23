<script lang="ts">
  import type { Snippet } from "svelte";
  import type { Accent } from "../../protocol/Accent";
  import Portrait from "../../ui/Portrait.svelte";
  import Shown from "../characters/Shown.svelte";

  type Props = {
    name: string;
    kind: string;
    line: string;
    href: string;
    src?: string | undefined;
    accent?: Accent | undefined;
    onvisit: () => void;
    /** A button beside it. */
    children?: Snippet;
  };
  let { name, kind, line, href, src, accent, onvisit, children }: Props = $props();
</script>

<li>
  <a {href} onclick={onvisit}>
    <Portrait {name} {...src && { src }} {...accent && { accent }} size="small" />
    <span class="words">
      <span class="name"><Shown text={name || "Without a name"} /></span>
      <span class="line">
        <!-- A scene and the story begun from it have the same name. -->
        <span class="kind">{kind}</span>
        <Shown text={line} />
      </span>
    </span>
  </a>
  {@render children?.()}
</li>

<style>
  li {
    display: flex;
    align-items: center;
    gap: 10px;
    border-bottom: 1px solid var(--line);
    border-image: var(--rule) 1;
  }
  a {
    display: flex;
    flex: 1;
    min-width: 0;
    align-items: center;
    gap: 12px;
    min-height: 58px;
    color: inherit;
    text-decoration: none;
  }
  a:hover .name {
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .words {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .name,
  .line {
    display: block;
    line-height: 1.25;
  }
  .name {
    font-weight: 700;
  }
  .line {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    color: var(--mut);
    font-size: 14px;
  }
  .kind::first-letter {
    text-transform: uppercase;
  }
  .kind {
    display: inline-block;
    margin-right: 4px;
    font-weight: 600;
  }
</style>
