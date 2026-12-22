<script lang="ts">
  import { type Accent, voiceClass } from "./theme";

  type Props = {
    name: string;
    /** An address made from the decrypted picture. Never one on another server. */
    src?: string;
    accent?: Accent;
    /** Tiny stands in a row of others, small beside a line of text. Full takes
        the width it is given. */
    size?: "tiny" | "small" | "medium" | "large" | "full";
  };

  let { name, src, accent = "gray", size = "medium" }: Props = $props();
</script>

<!-- A doorway. The name is always written beside it, so it is not read twice. -->
<span class={["arch", size, voiceClass(accent)]} aria-hidden="true">
  {#if src}
    <img {src} alt="" loading="lazy" decoding="async" />
  {:else}
    {[...name.trim()][0] ?? ""}
  {/if}
</span>

<style>
  .arch {
    display: grid;
    flex: none;
    place-items: center;
    overflow: hidden;
    border-radius: 999px 999px 4px 4px;
    border-bottom: 4px solid var(--voice);
    background: color-mix(in srgb, var(--voice) 22%, var(--panel));
    color: var(--voice);
    font: 700 20px/1 var(--head);
  }
  .tiny {
    width: 30px;
    height: 32px;
    border-bottom-width: 2px;
    font-size: 15px;
  }
  .tiny + :global(.tiny) {
    margin-left: -7px;
  }
  .small {
    width: 40px;
    height: 44px;
    border-bottom-width: 3px;
  }
  .medium {
    width: 56px;
    height: 64px;
    font-size: 27px;
  }
  .large {
    width: 84px;
    height: 98px;
    font-size: 40px;
  }
  .full {
    width: 100%;
    aspect-ratio: 1 / 1.08;
    font-size: 48px;
  }
  img {
    width: 100%;
    height: 100%;
    object-position: 50% 0;
  }
  @media (max-width: 640px) {
    .large {
      width: 60px;
      height: 70px;
    }
  }
</style>
