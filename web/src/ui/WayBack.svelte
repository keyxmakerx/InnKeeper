<script lang="ts">
  import Icon from "./Icon.svelte";

  type Props = {
    /** Where it leads, in the words of the page there, such as "Yours". */
    label: string;
    href?: string;
    /** In place of `href`, for one that does not leave the page, such as from one map to another. */
    onclick?: () => void;
  };

  let { label, href, onclick }: Props = $props();
</script>

<!-- First on a page that lies behind another one. On a phone the `Frame` then leaves out
     the navigation, so nobody is torn out of what they are doing. -->
<svelte:element this={href ? "a" : "button"} class="way-back" type={href ? undefined : "button"} role={href ? undefined : "button"} {href} {onclick}><Icon name="back" size={20} />{label}</svelte:element>

<style>
  .way-back {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 44px;
    margin: -10px 0 4px -6px;
    padding: 0 12px 0 0;
    color: var(--mut);
    font: 600 var(--label-size) / 1.2 var(--knob-font);
    text-align: left;
    text-decoration: none;
  }
  /* On a phone the assistant's round button stands at the end of its line. */
  @media (max-width: 640px) {
    .way-back {
      anchor-name: --way-back;
    }
    :global(.helped) .way-back {
      max-width: calc(100% - 52px);
    }
  }
  .way-back:hover {
    color: var(--ink);
    text-decoration: underline;
    text-underline-offset: 3px;
  }
</style>
