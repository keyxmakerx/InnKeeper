import type { LibraryLevel } from "../../../protocol/LibraryLevel";
import type { Piece } from "../../../protocol/Piece";
import type { Accent } from "../../../ui/theme";

/*
 * What the page of a new story shows, and what one can do there. The page keeps nothing
 * itself: it draws this and says what was pressed. All text is as the person reads it, with
 * “you” or a name for {{user}}. Characters that nobody can see are shown by the page.
 */

/** Not written yet, being written, or whole. Only what is whole can be opened or changed. */
export type Stage = "later" | "now" | "done";

/** One text of somebody, of the scene or of an event. */
export interface Part {
  id: string;
  /** Such as “What they are like”. */
  name: string;
  text: string;
  /** What is changed in its place, where it differs: “{{user}} waits” for “Robin waits”. */
  source?: string;
  /** It stands above already, so it only shows while it is changed: a name, an age, the line. */
  isAbove?: boolean;
  /** Who reads it, in words, such as “Only they and the narrator know this”. */
  reader?: string;
  /** One line, such as a name or an age. */
  isShort?: boolean;
  /** A secret: covered until the person looks. */
  isCovered?: boolean;
}

/** What one of today's cards says about somebody: a guessed age, a secret given away. */
export interface Note {
  id: string;
  text: string;
  /** What must be kept by itself today. “Begin” waits until this button was pressed, and its
   * words say what one agrees to, such as “63 is right”. */
  press?: string;
  /** It was pressed. */
  isDone?: boolean;
  /** Something that can be done about it and that nothing waits for, such as “Take Keeper’s words”. */
  act?: string;
  /** Nothing waits for it, but it is worth a look: a dot stands on their picture until they were
   * opened. For a secret that may be given away. */
  hasDot?: true;
}

export interface Person {
  id: string;
  stage: Stage;
  /** Empty while nobody knows it. */
  name: string;
  age: number | null;
  accent: Accent;
  line: string;
  /** The picture they have now, also one of the person's own. */
  face?: string;
  /** Up to three that fit. None before all faces are loaded, or where none fits. */
  offered: readonly string[];
  /** Under “More”, in this order. The name, the age and the line can be among them. */
  parts: readonly Part[];
  notes: readonly Note[];
  /** They stand in Yours already: nothing of them is changed here, but they can be left out. */
  isYours?: boolean;
  /** Once they are kept: the address of their page, where they are changed from then on. */
  page?: string;
  /** `face` is a picture of the person's own that is not saved yet. */
  isOwnPicture?: boolean;
}

export interface Happening {
  id: string;
  /** Such as “After about 12 messages”. */
  when: string;
  text: string;
  source?: string;
}

export interface NewStory {
  scene: {
    stage: Stage;
    name: string;
    /** Where it is, in one line. */
    place: string;
    /** What was picked, or else what `placeFor` finds. With neither it is the inn, as while playing. */
    picture?: string;
    /** Under “Change” beside the beginning, with the opening among them. */
    parts: readonly Part[];
    notes: readonly Note[];
    /** Once it is kept, as with somebody. */
    page?: string;
  };
  /** With no text the user writes first. With an empty `madeUp` Keeper did not say what it made up. */
  opening: { stage: Stage; text: string; madeUp?: string };
  /** Without whoever was left out, and without `you`. After a stop without those who never came. */
  people: readonly Person[];
  /** Left out, and can be put back. */
  out: readonly { id: string; name: string }[];
  you: {
    /** Not said yet. “Begin” waits for it. */
    as?: "mine" | "idea";
    /** Whom the person played last, or picked here. */
    mine?: {
      id: string;
      name: string;
      age: number | null;
      accent: Accent;
      face?: string;
      /** Only while they are played and have no picture yet: faces that fit, or none. `face` is
       * then the one picked here, which they get with the next press that keeps anything. */
      offered?: readonly string[];
    };
    /** Somebody whom Keeper wrote for them. */
    idea?: Person;
    /** All of the person's own. */
    personas: readonly Piece[];
  };
  /** With none, nothing comes by itself. */
  events: {
    stage: Stage;
    list: readonly Happening[];
    /** The person does not want them. */
    isOut: boolean;
  };
  level: LibraryLevel | null;
  /** Everybody, as `Level.svelte` wants them. */
  pieces: readonly Piece[];
  /** While Keeper writes: what, such as “Tobias Fenn” or “the beginning”. */
  writing?: { now: string; isStopping: boolean };
  /** “Begin” or “Only keep it” was pressed and is not over. */
  busy?: "begin" | "keep";
  /** What went wrong and what is missing. “Begin” goes on from there. */
  problem?: string;
  /** All of it is in Yours. */
  isKept: boolean;
}

/** `of` is the id of somebody, or “scene” or “events”. */
export interface Presses {
  /** None takes the picture away again. Also for `mine`, while faces are offered for them. */
  onface: (id: string, face: string | undefined) => void;
  /** A picture of the person's own. */
  onfile: (id: string, file: File) => void;
  /** One of the painted scenes for the story, or none. */
  onpicture: (src: string | undefined) => void;
  /** A text was changed. For an event the part is its id. */
  onchange: (of: string, part: string, text: string) => void;
  onagree: (of: string, note: string) => void;
  /** What `act` of a note offers. */
  onact: (of: string, note: string) => void;
  onout: (id: string) => void;
  onback: (id: string) => void;
  onas: (as: "mine" | "idea") => void;
  /** Another one of the person's own. They are `mine` then. */
  onpersona: (id: string) => void;
  /** Saves a new one. */
  onpersonaadd: (persona: Piece) => Promise<void>;
  onevents: (isOut: boolean) => void;
  /** What comes was uncovered, so it is no surprise any more. */
  onlook: () => void;
  onlevel: (level: LibraryLevel | null) => void;
  onage: (id: string, age: number) => void | Promise<unknown>;
  onstop: () => void;
  onkeep: () => void;
  onbegin: () => void;
  /** Back to Keeper's window. Nothing is lost. */
  onclose: () => void;
}
