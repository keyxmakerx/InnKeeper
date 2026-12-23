import { NAME } from "./name";

/**
 * What the assistant knows about the app. Ours, short and fixed. It goes to an
 * AI service, so it holds nothing about the person. Change it with the app.
 */
export const TOPICS = {
  stories:
    "Stories are on the start page. A story has a cast, a situation, lore, rules, events and openings, all on one page. Changes on that page save by themselves, and Undo takes them back. Play opens the story to play it.",
  playing:
    "Write in the box at the bottom. The characters on stage answer in turn. Tapping a portrait makes that character speak next. “Let them talk” lets the characters talk among themselves until the scene comes to rest. OOC beside the box says something outside the story. The button “You play” changes whom the person plays, and there can be several in one story. “What will be sent”, under “Turns and settings”, shows what goes to the AI next. Under a message are ways to hide it from the AI, delete it, go back to it or have a picture made of it.",
  characters:
    "To let characters talk among themselves, press “Let them talk” while playing. A character is made of sections, each with a title and a text. For each section the person chooses who reads it: everyone, this character and the narrator, only the narrator, or no AI. A locked section cannot be changed by an AI. A change to a character shows in every story that uses it. A character is changed on the page of a story, or on a page of its own: open it in the collection and press “Change”.",
  lore:
    "Lore is places, groups, things, rules, plots and events, kept in lorebooks. A piece is used always, when one of its trigger words comes up, or when another piece that links to it is used. Importance decides what is left out first when there is not enough room.",
  events:
    "An event starts by hand, after some messages, on trigger words, by chance or after another event. While it runs, the narrator is told its text. If there is no narrator, a section that only the narrator may read goes to nobody.",
  ledger:
    "The Ledger is a page for each character with what is true right now: what they do, what they wear, how they feel. It fills in by itself. The person can correct, lock and remove lines, and add their own, also one that counts a number such as health. “Outfits” keeps what somebody wears under a name, to put on again later.",
  memory:
    "While a story is played, an AI writes down by itself what matters later. “What is remembered” on the page where it is played shows that, and who knows it: a character is told only what happened while they were there. This is not a promise, and a small AI may miss that something is secret. The person can write, change, pin and delete memories, or switch it off.",
  map:
    "The map of a story draws itself from the places that the persona knows. “Map” on the page of a story opens it, and the pencil there changes it: move, add and join places, make rooms and floors, paint, and choose the look. While it is being changed, the person can write under “Say what to change” what they want, such as a river or a second floor. The AI is then told the names of the places that the persona knows, never of hidden ones or of the person's own marks. The change shows on the map as a draft, and nothing is saved before the person presses “Keep”.",
  collection:
    "The collection holds every character, lorebook and scene of the person, and under “You play” whom they play. “New character” and “New lorebook” make one there, and “Change” in what is open changes it outside of any story. Character cards (PNG or JSON) and lorebooks from other programs are brought in and saved as files there.",
  sharing:
    "“Share privately” gives a copy of a character, a lorebook or a story to one person with an account on this server. The person sees everything that goes along first, and sends the link themselves. The link works once and ends after 7 days. If whoever gets it reports it, whoever runs the server can read that one copy.",
  pictures:
    "Every character, piece of lore and story can have a picture. The person takes one of their own, or has an AI paint one, if they have a service that makes pictures. This assistant makes no pictures.",
  library:
    "The library holds characters, lorebooks and scenes that people on this server published for each other. “Make it mine” puts a copy into the person's collection. Everyone starts with SFW, and turns on NSFW and Edge or hides single themes in the library itself. What is hidden there is not found here either. When this assistant searches the library, the chosen AI is told the names and lines it finds. To publish something of their own, the person presses “Publish something” in the library, picks a pen name and sees everything that will be readable first. Other people see the pen name, and whoever runs the server can see the account behind it. Published things can be read by the server, unlike private ones, and copies that were taken stay after it is withdrawn.",
  ai_services:
    "AI services are set up on the page “AI services”: an online service with a key, or a program on the person's own computer such as Ollama. Whoever runs this InnKeeper may offer models too. The default model is chosen there. If there are several models, this assistant can have one of its own: it is picked there, or by pressing the model's name under the box in this window, and it is remembered. Without one it uses the default model. A story asks once before a new service may read it.",
  privacy:
    "What the person writes is locked in their browser. Whoever runs this InnKeeper cannot read it in the database. An AI service reads what it is sent, because it has to answer. A model that is offered by this InnKeeper gets its requests through the server, which passes them on and does not store them. Only the password, a passkey or the recovery code opens the stories. Whoever loses all of them cannot open them again, and nobody can help.",
  security:
    "“Security” is a page of the settings. It has the password, passkeys, a new recovery code, codes from a phone, where the person is signed in, and “Delete my account”. A password can be reset by email if the address was confirmed, unless the person switches that off there. That brings back the account, but the stories stay locked until the old password, a passkey or the recovery code opens them. “Save everything to a file” makes a locked copy of all that the person has, and brings one back. A copy opens with the password or recovery code of the day it was made, also after they were changed.",
  assistant: `${NAME} finds the person's things and what others published, explains the app and writes drafts of characters, scenes and lore, or of changes to them. The person keeps, changes or throws away each part, and nothing is saved before that. It cannot publish, delete, spend money, or change passwords, keys or AI services. The conversation is not saved: it is gone when the page closes or locks.`,
} as const;

export type Topic = keyof typeof TOPICS;

export const isTopic = (value: unknown): value is Topic =>
  typeof value === "string" && Object.hasOwn(TOPICS, value);
