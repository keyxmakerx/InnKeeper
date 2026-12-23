import { cubicOut } from "svelte/easing";
import { prefersReducedMotion } from "svelte/motion";
import { fade, type SlideParams, slide, type TransitionConfig } from "svelte/transition";

/*
 * For what CSS alone cannot do: something that has to stay on the page until it
 * has gone. Everything here stands still for people who ask their device for
 * less motion, and in the browser tests.
 */
const still = (node: Element) => prefersReducedMotion.current || !("animate" in node);

/** Unfolds a thing where it stands, and folds it again. */
export const unfold = (node: Element, options: SlideParams = {}): TransitionConfig =>
  still(node) ? { duration: 0 } : slide(node, { duration: 280, easing: cubicOut, ...options });

/** One picture turns into another, or something goes without a jump. */
export const dissolve = (node: Element, { duration = 200 } = {}): TransitionConfig =>
  still(node) ? { duration: 0 } : fade(node, { duration });
