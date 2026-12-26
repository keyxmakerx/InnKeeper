<script lang="ts">
  import Icon from "./Icon.svelte";

  /** Where it leads, in the words of the page there, such as "Yours". */
  type Props = { label: string; href: string };

  let { label, href }: Props = $props();
</script>

<!-- First on a page that lies behind another one. On a phone the `Frame` then leaves out
     the navigation, so nobody is torn out of what they are doing. -->
<a class="way-back" {href}><Icon name="back" size={20} />{label}</a>

<style>
  a {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 44px;
    margin: -10px 0 4px -6px;
    padding-right: 12px;
    color: var(--mut);
    font: 600 var(--label-size) / 1.2 var(--knob-font);
    text-decoration: none;
  }
  a:hover {
    color: var(--ink);
    text-decoration: underline;
    text-underline-offset: 3px;
  }
</style>
