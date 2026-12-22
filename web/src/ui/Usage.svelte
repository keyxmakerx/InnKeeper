<script lang="ts">
  import Icon from "./Icon.svelte";
  import IconButton from "./IconButton.svelte";
  import { left, paceOf, type UsageCount, type UsageShare } from "./usage";

  type Props = {
    /** What the service itself says about its limits, the narrowest one first. */
    shares?: readonly UsageShare[];
    /** Money that is left there, as people write it, such as "$7.42". */
    balance?: { left: string; line?: string; low?: boolean };
    /** What InnKeeper counted itself, the oldest first. Every service has this, also one that says nothing. */
    counts?: readonly UsageCount[];
    /** What was counted, such as "replies". */
    unit?: string;
    /** Said where the service itself says nothing. */
    silent?: string;
    /** Whose use it is and who sees it, in one line. */
    note?: string;
    /** When the service was last asked, such as "2 minutes ago". */
    asked?: string;
    onask?: () => void;
    asking?: boolean;
    /** The service was asked and gave no answer. */
    failed?: boolean;
  };

  let { shares = [], balance, counts = [], unit = "replies", silent = "This service doesn’t say how much is left, so InnKeeper counts for you.", note, asked, onask, asking = false, failed = false }: Props = $props();

  const says = $derived(shares.length > 0 || !!balance);
  const most = $derived(Math.max(1, ...counts.map((one) => one.count)));
  const total = $derived(counts.reduce((sum, one) => sum + one.count, 0));
  let looked = $state<number>();
  const number = new Intl.NumberFormat("en");
</script>

<!-- How much of an AI service was used. It looks whole whether the service says something or not. -->
<div class="usage">
  {#if balance}
    <div class="money">
      <span class="coin" aria-hidden="true"><Icon name="coin" size={20} /></span>
      <p><b>{balance.left}</b> left{#if balance.line}<small>{balance.line}</small>{/if}</p>
      {#if balance.low}<span class="warn"><Icon name="warning" size={16} />Running low</span>{/if}
    </div>
  {/if}
  {#each shares as share (share.label)}
    {const rest = $derived(left(share.used))}
    {const pace = $derived(paceOf(share))}
    <div class="share">
      <p class="head"><b>{rest}%</b> left {share.label}</p>
      <div class={["bar", { low: pace.low }]} role="meter" aria-label="Used {share.label}" aria-valuemin="0" aria-valuemax="100" aria-valuenow={100 - rest} aria-valuetext="{100 - rest}% used">
        <span class="fill" style:width="{100 - rest}%"></span>
        {#if share.passed !== undefined}<span class="today" style:left="{Math.min(1, Math.max(0, share.passed)) * 100}%"><small>now</small></span>{/if}
      </div>
      <p class="under"><span>{#if pace.low}<Icon name="warning" size={16} />{/if}{pace.words}</span>{#if share.resets}<span>Full again {share.resets}</span>{/if}</p>
    </div>
  {/each}
  {#if counts.length}
    <div class="counted">
      <p class="head">{#if looked === undefined}<b>{number.format(total)}</b> {unit} in {counts.length} {counts[0]!.span ?? "days"}{:else}<b>{number.format(counts[looked]!.count)}</b> {unit}, {counts[looked]!.name}{/if}</p>
      <div class="days" role="group" aria-label="{unit} by {counts[0]!.span ?? 'days'}">
        {#each counts as one, index (index)}
          <button type="button" aria-label="{one.name}: {number.format(one.count)} {unit}" aria-pressed={looked === index} onclick={() => (looked = looked === index ? undefined : index)} onpointerenter={(event) => event.pointerType === "mouse" && (looked = index)} onpointerleave={(event) => event.pointerType === "mouse" && (looked = undefined)}>
            <span class="well"><span class={{ none: !one.count }} style:height="{(one.count / most) * 100}%"></span></span>
            <small>{one.short}</small>
          </button>
        {/each}
      </div>
    </div>
  {/if}
  <div class="foot">
    <p>
      {#if failed}<b class="warn"><Icon name="warning" size={16} />It gave no answer just now.</b> What it said before may be old.
      {:else if !says}{silent}{/if}
      {note}
      {#if asked && says}Asked {asked}.{/if}
    </p>
    {#if onask && says}<IconButton icon="retry" label={asking ? "Asking the service" : "Ask the service again"} disabled={asking} onclick={onask} />{/if}
  </div>
</div>

<style>
  .usage {
    display: grid;
    gap: 18px;
    padding: 16px;
    background: linear-gradient(color-mix(in srgb, var(--brass) 13%, var(--drawer)), var(--drawer) 65%);
    border-radius: 14px;
  }
  p {
    margin: 0;
  }
  .head b,
  .money b {
    font: 700 30px/1 var(--head);
  }
  .share {
    display: grid;
    gap: 8px;
  }
  .bar {
    position: relative;
    height: 14px;
    margin-top: 12px;
    background: color-mix(in srgb, var(--brass) 26%, var(--drawer));
    border-radius: 7px;
  }
  .fill {
    position: absolute;
    inset: 0 auto 0 0;
    min-width: 14px;
    background: light-dark(#b07a1e, var(--brass));
    border-radius: 7px 4px 4px 7px;
    transition: width 0.6s ease-out;
  }
  .low .fill {
    background: var(--bad);
  }
  /* How far the week has gone: ahead of it or behind it shows at a glance. */
  .today {
    position: absolute;
    top: -5px;
    bottom: -5px;
    width: 3px;
    background: var(--ink);
    border-radius: 2px;
    outline: 2px solid var(--drawer);
    translate: -50%;
  }
  .today small {
    position: absolute;
    bottom: 100%;
    left: 50%;
    color: var(--mut);
    font-size: 13px;
    line-height: 1.3;
    translate: -50%;
  }
  .under {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 2px 16px;
    color: var(--mut);
    font-size: 14px;
  }
  .under span,
  .warn {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .low + .under span:first-child,
  .warn {
    color: var(--bad);
    font-weight: 600;
  }
  .money {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 12px;
  }
  .money p {
    flex: 1;
  }
  .money small {
    display: block;
    color: var(--mut);
    font-size: 14px;
  }
  .coin {
    display: grid;
    place-items: center;
    width: 42px;
    height: 42px;
    color: var(--onbrass);
    background: var(--brass);
    border-radius: 50%;
  }
  .counted {
    display: grid;
    gap: 6px;
  }
  .days {
    display: flex;
    gap: 2px;
  }
  .days button {
    display: grid;
    flex: 1;
    gap: 4px;
    justify-items: center;
    min-width: 0;
    min-height: 44px;
    padding: 0;
    color: var(--mut);
  }
  .well {
    display: flex;
    align-items: end;
    width: min(100%, 24px);
    height: 54px;
  }
  .well > span {
    width: 100%;
    min-height: 3px;
    background: light-dark(#b07a1e, var(--brass));
    border-radius: 4px 4px 0 0;
    transition: height 0.6s ease-out;
  }
  .well > .none {
    background: var(--edge);
    opacity: 0.5;
  }
  .days button[aria-pressed="true"] {
    color: var(--ink);
    font-weight: 700;
  }
  .days button[aria-pressed="true"] .well > span {
    background: var(--ink);
  }
  .days small {
    font-size: 13px;
  }
  .foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    color: var(--mut);
    font-size: 14px;
  }
</style>
