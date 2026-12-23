import type { decide, makePicture, Readers, speak, stream } from "../ai";
import type { HostStore } from "./host";

/** All that sends something of a story to an AI service. */
export interface Asks {
  stream: typeof stream;
  decide: typeof decide;
  makePicture: typeof makePicture;
  speak: typeof speak;
}

/** The same for a shared story. Right before anything goes out it looks again who is in
 * the story and what they have said yes to. Another window may have let somebody in. */
export function gate(store: Pick<HostStore, "agreed">, asks: Asks): Asks {
  const now = (readers: Readers) => store.agreed(readers);
  return {
    stream: async function* (target, chat, readers, signal) {
      yield* asks.stream(target, chat, await now(readers), signal);
    },
    decide: async (target, state, questions, readers, signal) => asks.decide(target, state, questions, await now(readers), signal),
    makePicture: async (target, picture, readers, more) => asks.makePicture(target, picture, await now(readers), more),
    speak: async (target, utterance, readers, signal) => asks.speak(target, utterance, await now(readers), signal),
  };
}
