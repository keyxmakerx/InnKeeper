<script lang="ts">
  import type { Snippet } from "svelte";
  import Icon from "./Icon.svelte";
  import { isLow, left, paceOf, tightest, type UsageCount, type UsageShare } from "./usage";

  type Props = {
    /** The service, or a model that somebody offers. */
    name: string;
    /** What the service itself says about its limits. */
    shares?: readonly UsageShare[];
    /** Money that is left there, as people write it, such as "$7.42". */
    balance?: { left: string; line?: string; low?: boolean };
    /** What InnKeeper counted itself, the oldest first. Every service has this, also one that says nothing. */
    counts?: readonly UsageCount[];
    /** What was counted, and over how long. */
    unit?: string;
    span?: string;
    /** Whose use it is and who sees it, in one line. */
    note?: string;
    /** When the service last answered, such as "2 minutes ago". */
    asked?: string;
    /** Leave out for a service that says nothing about it. */
    onask?: () => void;
    asking?: boolean;
    /** The service was asked and gave no answer. */
    failed?: boolean;
    open?: boolean;
    /** Below the details, such as a button to change the service. */
    children?: Snippet;
  };

  let { name, shares = [], balance, counts = [], unit = "replies", span = "7 days", note, asked, onask, asking = false, failed = false, open = $bindable(false), children }: Props = $props();
  const id = $props.id();

  const number = new Intl.NumberFormat("en");
  const first = $derived(tightest(shares));
  const low = $derived(first ? isLow(first) : !!balance?.low);
  const most = $derived(Math.max(1, ...counts.map((one) => one.count)));
  const total = $derived(counts.reduce((sum, one) => sum + one.count, 0));
  const percent = (share: UsageShare) => (share.used === undefined ? "Not known" : `${left(share.used)}% left`);
  let looked = $state<number>();
</script>

{#snippet bar(share: UsageShare)}
  <span class={["bar", { low: isLow(share), unknown: share.used === undefined }]}><span style:width="{share.used === undefined ? 0 : 100 - left(share.used)}%"></span></span>
{/snippet}

<!-- How much of an AI service is used, in one line. The rest unfolds. It looks whole whether the service says something or not. -->
<div class={["usage", { open }]}>
  <button class="line" type="button" aria-expanded={open} aria-controls="{id}-in" onclick={() => (open = !open)}>
    <b class="name">{name}</b>
    {#if first}
      {@render bar(first)}
      <span class={["value", { low }]}>{#if low || failed}<Icon name="warning" size={14} />{/if}{percent(first)}</span>
    {:else if balance}
      <span class={["value", { low }]}>{#if low || failed}<Icon name="warning" size={14} />{/if}{balance.left} left</span>
    {:else if counts.length}
      <span class="spark" aria-hidden="true">{#each counts as one, index (index)}<span class={{ none: !one.count }} style:height="{(one.count / most) * 100}%"></span>{/each}</span>
      <span class="value">{number.format(total)} {unit}</span>
    {/if}
    <span class="arrow"><Icon name="next" size={16} /></span>
  </button>
  <div class="in" id="{id}-in">
    {#if open}
      <div class="details">
        {#each shares as share, index (index)}
          <div class="share">
            {#if shares.length > 1}<p>{percent(share)} {share.label}</p>{@render bar(share)}{/if}
            <p class={["mut", { low: isLow(share) }]}>{[paceOf(share), share.resets && `Starts again ${share.resets}`].filter(Boolean).join(". ")}</p>
          </div>
        {/each}
        {#if balance?.line}<p>{balance.line}</p>{/if}
        {#if counts.length}
          <div class="counted">
            <p aria-live="polite">{looked === undefined ? `${number.format(total)} ${unit} in ${span}` : `${counts[looked]!.name}: ${number.format(counts[looked]!.count)}`}</p>
            <div class="days" role="group" aria-label="One by one">
              {#each counts as one, index (index)}
                <button type="button" aria-label="{one.name}: {number.format(one.count)}" aria-pressed={looked === index} onclick={() => (looked = looked === index ? undefined : index)}>
                  <span class="well"><span class={{ none: !one.count }} style:height="{(one.count / most) * 100}%"></span></span>
                </button>
              {/each}
            </div>
          </div>
        {/if}
        <div class="foot">
          <p class="mut">
            {#if failed}<span class="low">It gave no answer just now, so this may be old.</span>{:else if !first && !balance && (asked || !onask)}The service doesn’t say how much is left.{/if}
            {note}
            {#if onask}<button class="ask" type="button" disabled={asking} onclick={onask}>{asking ? "Checking…" : asked ? `Checked ${asked}` : "Check how much is left"}{#if asked}<span class="unseen">. Check again</span>{/if}<Icon name="retry" size={13} /></button>{/if}
          </p>
          {@render children?.()}
        </div>
      </div>
    {/if}
  </div>
</div>

<style>
  .usage {
    --full: light-dark(#a8741c, var(--brass));
    border-radius: var(--r);
    transition: background 0.25s;
  }
  .usage + :global(.usage) {
    border-top: 1px solid var(--line);
    border-image: var(--rule) 1;
  }
  .open {
    background: color-mix(in srgb, var(--brass) 10%, #0000);
  }
  p {
    margin: 0;
  }
  .line {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    min-height: 44px;
    padding: 0 10px 0 12px;
    text-align: left;
    border-radius: var(--r);
  }
  .line:hover {
    background: color-mix(in srgb, var(--brass) 10%, #0000);
  }
  .name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .value {
    display: inline-flex;
    align-items: center;
    justify-content: end;
    gap: 4px;
    min-width: 72px;
    font-size: 14px;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .low {
    color: var(--bad);
  }
  .bar {
    flex: none;
    width: 72px;
    height: 6px;
    overflow: hidden;
    background: color-mix(in srgb, var(--full) 24%, #0000);
    border-radius: min(var(--r), 3px);
  }
  .bar > span {
    display: block;
    height: 100%;
    background: var(--full);
    border-radius: min(var(--r), 3px);
    transition: width 0.5s ease-out;
  }
  .bar.low > span {
    background: var(--bad);
  }
  .bar.unknown {
    background: repeating-linear-gradient(90deg, var(--edge) 0 4px, #0000 4px 8px);
    opacity: 0.6;
  }
  .spark {
    display: flex;
    flex: none;
    align-items: end;
    gap: 2px;
    width: 72px;
    height: 18px;
  }
  .spark > span,
  .well > span {
    flex: 1;
    min-height: 2px;
    background: var(--full);
    border-radius: 2px 2px 0 0;
    transition: height 0.5s ease-out;
  }
  .none.none {
    background: color-mix(in srgb, var(--full) 34%, #0000);
  }
  .arrow {
    display: grid;
    color: var(--mut);
    transition: rotate 0.2s;
  }
  .open .arrow {
    rotate: 90deg;
  }
  .details {
    display: grid;
    gap: 4px;
    padding: 0 12px 10px;
    font-size: 14px;
    animation: comes 0.25s ease-out;
  }
  @keyframes comes {
    from {
      opacity: 0;
      translate: 0 -6px;
    }
  }
  .share {
    display: grid;
    gap: 4px;
  }
  .foot {
    display: flex;
    align-items: end;
    justify-content: space-between;
    gap: 12px;
  }
  .share .bar {
    width: 100%;
  }
  .mut {
    color: var(--mut);
  }
  .mut.low {
    color: var(--bad);
  }
  .counted {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }
  .days {
    display: flex;
    flex: none;
  }
  .days button {
    display: grid;
    place-items: center;
    width: 24px;
    min-height: 44px;
    padding: 0;
  }
  .well {
    display: flex;
    align-items: end;
    width: 14px;
    height: 26px;
  }
  .days button[aria-pressed="true"] .well > span {
    background: var(--ink);
  }
  .ask {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-height: 24px;
    padding: 0;
    color: var(--acc);
  }
</style>
