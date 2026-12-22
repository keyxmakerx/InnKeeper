/** What can start an event. */
export type StartValue =
  | { type: "messages"; messages: number }
  | { type: "words"; words: string[] }
  | { type: "chance"; percent: number }
  | { type: "event"; event: string }
  /** `watched`: a small extra AI request asks whether it has happened. */
  | { type: "reached"; point: string; watched: boolean };

/** One way an event can end. */
export type OutcomeValue = {
  id: string;
  point: string;
  watched: boolean;
  /** What is remembered afterwards. Empty means `point`. */
  fact: string;
  /** Only the narrator remembers it. */
  unnoticed: boolean;
};

export type PlanValue = {
  /** Any one of these starts it. */
  starts: StartValue[];
  /** Ends by itself after this many messages. */
  lasts?: number;
  outcomes: OutcomeValue[];
  /** Can happen again after this many messages. */
  again?: number;
};
