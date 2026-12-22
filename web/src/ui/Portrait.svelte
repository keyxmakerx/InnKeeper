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
    position: relative;
    overflow: hidden;
    border-radius: 50% 50% var(--foot, 10px) var(--foot, 10px) / 46% 46% var(--foot, 10px) var(--foot, 10px);
    background: linear-gradient(color-mix(in srgb, var(--voice) 7%, var(--panel)), color-mix(in srgb, var(--voice) 20%, var(--panel)));
    color: color-mix(in srgb, var(--voice) 72%, var(--ink));
    font: 700 20px/1 var(--head);
  }
  /* Their colour rises from the floor and fades, under whatever the picture shows. */
  .arch:has(img)::after {
    content: "";
    position: absolute;
    inset: 58% 0 0;
    background: linear-gradient(#0000, color-mix(in srgb, var(--voice) 82%, #0000));
  }
  .tiny {
    width: 30px;
    height: 32px;
    --foot: 5px;
    font-size: 15px;
  }
  .tiny + :global(.tiny) {
    margin-left: -7px;
  }
  .small {
    width: 40px;
    height: 44px;
    --foot: 7px;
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
    animation: fade 0.6s ease-out;
  }
  @media (max-width: 640px) {
    .large {
      width: 60px;
      height: 70px;
    }
  }
</style>
