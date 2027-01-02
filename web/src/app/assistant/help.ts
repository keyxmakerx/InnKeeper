import type { Screen } from "../shell/address";
import { NAME } from "./name";

/**
 * What the assistant knows about the app. Ours, short and fixed. It goes to an
 * AI service, so it holds nothing about the person. Change it with the app.
 *
 * With each request go only the names of the topics. A text is sent once the
 * AI asks for it, so keep each to what one question needs.
 */
export const TOPICS = {
  begin:
    "A story needs an AI first: “AI services” is the page for that, unless whoever runs this server offers one. Then there are four ways, all on the start page or in the collection: one of the stories that come with the app, a new story of one's own, “Begin a story” in what is open in the collection, or a chat brought in from SillyTavern. A new story that this assistant writes comes on a page of its own, with its people, faces to pick, how it begins and how open it is. “Begin” there keeps all of it and starts. If the page was closed, “Open the page” in the assistant's window opens it again. Before the first message the person picks whom they play and how it begins.",
  stories:
    "Stories are on the start page. There the person can rename one, put it in a folder, pin it, put it in the archive, save it as text or delete it. The page of a story has its people, situation, world, rules, events, narrator and how it begins. “Turns and settings” while playing leads there with “Change the story and its people”. Changes on that page save by themselves, and Undo takes them back.",
  playing:
    "Write in the box at the bottom. The characters on stage answer in turn, and tapping a portrait makes that one speak next. “Suggest” in the box writes something for the person's own turn, and “Write it out” makes full sentences of what stands there. Nothing is sent before they send it. OOC beside the box says something outside the story. “Nudge the next reply” gives a hint for one reply. “You play” changes whom they play, and there can be several in one story. Under a message are ways to write it again, also with a wish, hide it from the AI, delete it, go back to it, or make a picture of it. Another try keeps the first, and arrows lead between them. “Finish this reply” goes on where one broke off. “Here” in the bar below lists who is in the scene, on a wide screen beside the story. “Send out” there takes somebody out of it, and “Bring in” takes them back, both without asking an AI. The Ledger, “What is remembered” and “Voices” are under it.",
  turns:
    "“Turns and settings” has parts that unfold: “How it is told”, “Who speaks when”, “Memory, Ledger and lore”, “What you see”, “Events” and “Who may read it”. “Who speaks when” has who answers and in which order, how many replies follow a message, the pause before each, and “Let them talk”, with which the characters talk among themselves until the scene comes to rest or a limit is reached. An optional scene director, a small and quick AI, picks who speaks next, and who answers a message that names nobody. It costs one small request more after most replies and messages. “Memory, Ledger and lore” also has how much characters keep in mind: More forgets less, and in a long story each reply costs about half as many tokens again. Less costs about 40% fewer and forgets sooner. Switches in the other parts: a Ledger, lore that fits, time and place, whether the group may split up. “What will be sent” above them shows what goes to the AI next.",
  close:
    "“NSFW” and “Edge” in the settings say how it goes when people get close, in all of the person's stories of that level: who may make the first move, the pace, how it is told, what comes after, a word of one's own that ends it, and own fields such as a pet name. Edge takes everything from NSFW and adds themes and who leads. “When it gets close” under “Turns and settings” of a story changes it there only, also who may begin. It is sent only while a scene is close, a few fields at a time. It needs a story marked NSFW or Edge in which everybody has a stated age of 18 or over, whoever the person plays too. It does nothing with somebody under 18 or where others play or have played. “Stop”, a gentle no and the own word end it, and nobody begins again in that scene. Likes and limits come first. It notices closeness by English words and may miss it in other languages. It is never shared. This assistant drafts all of it on cards, except the level, who may begin and the word.",
  characters:
    "A character has sections, each with a title and a text. For each section the person chooses who reads it: everyone, this character and the narrator, only the narrator, or no AI. A locked section cannot be changed by an AI. “Add a trait” under “Personality” suggests some while the person types, and takes their own. One or two show best, and more cost more tokens. A story can leave them out with “Traits” under “How they talk” in “Turns and settings”. Beside the sections stand outfits, how they begin a story, how much they say, how important they are, and tags. This assistant drafts that too, and picks, writes and takes off traits. A character can have nicknames, an AI model, lorebooks, openings and example lines of their own. “Somebody new” makes one in three steps, and an AI can write it from one sentence. The person plays a persona, made the same way. Characters are changed in the collection with “Change”, or on the page of a story, where a change counts only there.",
  ties:
    `“Connections” on the page of a character, a place or lore says who and what belongs to them: family, friends, a home, things. Each has a word, a line, and who may know it. The narrator and the character are told of them. The person can choose the persona they play, or type a name without a page. Each side has its own line, so what the brother says stands on the brother's page. “Let ${NAME} fill it in” drafts some, and it does both sides when asked for “make Tobias her brother”. What only the narrator knows is covered until the person looks. “Mind map” there, and beside “People” on the page of a story or scene, shows all of it as a picture or a list. While playing, “Who they are to each other” is under “Here”. Lore comes along with somebody only if the switch in its connection says so.`,
  changes_in_a_story:
    "Each story keeps its own version of its people and lore. What is changed on the page of a story counts only there, and the original in the collection stays. “Also change the original” there makes the change for all, and “Back to the original” drops it. A change to an original shows in every story without a version of its own. An AI called the Scribe can also notice that lore changed in a story. Mostly it only suggests, “What the Scribe changed” lists it all, and each can be taken back.",
  lore:
    "Lore is places, groups, things, rules, plots and events, kept in lorebooks. A piece is used always, when one of its trigger words comes up, or when another piece that links to it is used. “Bring in lore that fits”, under “Turns and settings”, also finds it by its meaning, without an extra request. Importance decides what is left out first when there is not enough room. “How people talk here”, under “Turns and settings”, gives the AI a note and three samples of everyday talk for the world of the story, such as fantasy or a city today. It starts switched off, is a rule of that story, and its words can be changed. “Your kinds” in the collection makes new kinds of lore, such as spells.",
  events:
    "An event starts by hand, after some messages, on trigger words, by chance, after another event, or at a time in the story, such as day 3 in the evening, every evening or nine on the clock. That time is read from the time and place of the messages, in English, and an event that the story skips past starts right then. While it runs, the narrator is told its text. If there is no narrator, a section that only the narrator may read goes to nobody. With a new scene Keeper writes two events, which wait covered on its card: “Look” shows them, “Leave them out” drops them. Unless looked at, they stay spoilers in the story too, and their names are covered on its page until “Show the surprises”. The first starts after 12 messages, the second once the first is over. A scene that exists gets them only when asked. Events are written on the page of a story, and started by hand under “Turns and settings”. There one can also wish for something: it comes once, and nobody, no AI either, is told when.",
  ledger:
    "The Ledger is a page for each character with what is true right now: what they do, what they wear, how they feel. It fills in by itself, with one more AI request every few messages, and can be switched on or off under “Turns and settings”. The person can correct, lock and remove lines, and add their own, also one that counts a number such as health. “Outfits” keeps what somebody wears under a name, to put on again later. Moods start switched off. The switch “Moods” is under “How they talk” in “Turns and settings”. With it on, “Set a mood” suggests moods while the person types, and takes words of their own. A mood colours the next few replies of that character and then wears off. While a story is open, this assistant can be asked for a change, such as that somebody took off a coat, or for a mood, and shows it as a draft. With a mood it also offers to switch “Moods” on. Locked lines, and where somebody is heading, it leaves to the person. A small AI may keep it badly.",
  memory:
    "While a story is played, an AI writes down by itself what matters later. “What is remembered” under “Here” while playing shows that, and who knows it: a character is told only what happened while they were there. This is not a promise, and a small AI may miss that something is secret. The person can write, change, pin and delete memories, switch it off, and choose how many messages are read at once. While a story is open, this assistant can also be asked to reword, add or drop a memory, or to change who knows it, and shows that as a draft. “Also find old messages by their meaning” works for stories in English and downloads 20 MB once. Nothing of the story leaves the device for it.",
  search:
    "“Search in all stories” on the start page and “Search this story” under “Turns and settings” look for words in the messages. It happens in the browser, so the words go nowhere, and with many long stories it takes a while. Where the story went another way, a tap on what was found goes there. The collection and each lorebook have a search of their own. This assistant can look for words in one story too.",
  map:
    "The map of a story draws itself from the places that the persona knows. “Map” in the bar at the bottom of a story opens it. Its settings choose “Drawn”, “3D” or “Picture”, a picture under the places that is one of the person's own or painted by an AI. Characters walk on it by what the Ledger says, and a tap on somebody can give them a usual place. “Show hidden places” and “Show everyone” give away what the persona does not know. “Draw” and “Add” below the map move, add and join places, make rooms and floors, paint with brushes, and put things on it, also ones the person made. A larger map around it is made in its settings. While it is being changed, “Say what to change” takes what they want, and “Draw this place” draws a whole house or village. The AI is then told the names of the places that the persona knows, never of hidden ones or of the person's own marks. The change shows as a draft, and only “Keep” saves it.",
  together:
    "“Play it with others” under “Turns and settings” invites up to five people, each with a link that works once and ends after 7 days. Whoever opens it asks to join, compares a short code with the host, and picks whom they play. The host's AI answers for all, so the characters wait while the host is away, and everybody agrees first to each AI service that reads the story. The others get the story, the Ledger and the map as their own persona knows them. The characters' secrets, the narrator's plans, all memories and the host's notes stay with the host. What happens without one's persona is covered, for the suspense, and a tap opens it. Whoever leaves can keep a copy of what they could read. This assistant cannot look into stories that somebody else hosts.",
  splitting_up:
    "With “The group may split up” under “Turns and settings”, some can stay behind when others go to another place, and meet again later. It works alone and with others, in a story that has a map. Each character hears only what happens where they are. The AI then plays one place after the other, which costs more and takes longer. What happens where the persona is not is covered, and a tap opens it. “Always show what happens elsewhere” opens all of it.",
  levels:
    "“SFW, NSFW and Edge” in the settings has a box for SFW. The boxes for the other two stand under “Anything else” on “NSFW” and “Edge”. What the person writes there counts in all their stories of that level, from the next reply on, also in those they already play. Every AI that writes in such a story reads it, and it costs tokens with each reply: about 130 for 100 words. For something that only some services may know, “Your taste” is the place. With somebody under 18 in a story only the text for SFW counts, whatever the level, and nothing written there changes that nobody under 18 is part of anything sexual. It does nothing in stories where others play or have played, and is never shared. For one scene or one story there is an “Author’s note” on its page. A story takes over the note of its scene when it begins. A note is never published or shared. Asked for it, this assistant drafts a level's text or a note. It never offers one by itself, and never sets a level.",
  taste:
    "“Your taste” in the settings holds what the person enjoys in stories and what they are tired of, whoever they play. Now and then the narrator beside the characters makes room for one of these, in one reply, without being told why. A character never knows it. The person says there which AI service may get the lines. While they play, the app can also notice something: it waits on that page for a yes or no. A soft dot at “Turns and settings” or at “Settings” leads to “Worth a look”, which holds this and what the Scribe is not sure about in the open story. Nothing else in the story tells of it. It does nothing in a story where others play or have played, or with anybody under 18 in it, and “Use my taste” is missing there. Elsewhere that switch under “Turns and settings” turns it off for one story. “Not again” under a reply picks words that characters keep opening with, and InnKeeper cuts them. “Words you’re tired of” in the settings has the list.",
  likes_and_limits:
    "Each persona has a page “Likes and limits”: open the persona in the collection, press “Change”, then “Open the page”. Limits are what the person does not want. Every AI that writes is told them in each request, which is a strong instruction and no guarantee. Secret wishes are what they hope for. No AI that writes the story is told a wish: now and then it gets a small hint, and never why. An AI writes the hints only after a yes, or the person does. In a story with others wishes have no effect, and one's limits do not travel into a story that somebody else hosts, so tell the host. This assistant is told neither wishes nor limits, so it cannot say what stands there.",
  reading_aloud:
    "“Voices” under “Here” in a story chooses who reads aloud: a voice of the device, a service, or the voices that whoever runs the server switched on. Each character and the narrator can have a voice, a second one mixed in, and a pace, and each can be tried. If a service or the voices of the server read, this assistant can also choose, for one character or for everybody in the open story, and shows a draft in which each voice can be heard before it is kept. It is told nothing of the device's own voices. “Read new replies aloud” does it by itself. A service gets the text that it reads, and some charge for its length. The voices do not act out feelings, and each reads well only in its own language.",
  pictures:
    "Every character, piece of lore and story can have a picture. The person takes one of their own, or has an AI paint one, if they have a service that makes pictures. “Picture of this moment” under a message paints the scene. Many services charge for each picture. This assistant makes no pictures.",
  collection:
    "The collection holds every character, lorebook and scene of the person, and under “You play” whom they play. “New character” and “New lorebook” make one there, and “Change” in what is open changes it for every story that has no version of its own. A scene, under “Scenes”, is a beginning that several stories can start from: its situation, its people and its first message. A story that this assistant wrote is saved there, and shows on the start page once it has begun. A scene can be changed before that. What is open there can also be saved as a file, shared privately or deleted. To delete many at once: “Choose several”, “All”, then “Delete”, here and on the start page. The window lists them, and anything unticked there stays. What is deleted waits in the “Trash can” of the collection for 30 days, unless “Delete for good now” is ticked. There the person can bring it back. This assistant cannot see it there.",
  bringing_in:
    "“Bring in files” in the collection takes character cards (PNG or JSON) and lorebooks from SillyTavern and other programs. “Bring in a chat from SillyTavern” on the start page makes a story of a saved chat. The file does not say who was there, so everybody in it counts as having heard all of it, and memory begins after it, unless the person has it read. The other way round, characters and lorebooks are saved as files from the collection, and a story with “Save as text” in its menu on the start page. Such files are not locked.",
  sharing:
    "“Share privately” gives a copy of a character, a lorebook or a story to one person with an account on this server. The map of a story goes along if the person turns that on. The person sees everything that goes along first, and sends the link themselves. The link works once and ends after 7 days. If whoever gets it reports it, whoever runs the server can read that one copy. To play one story at the same time, use “Play it with others” instead.",
  library:
    "The library holds characters, lorebooks, scenes and maps that people on this server published for each other. “Keep for later” puts a copy into the person's collection, “Play” begins a story from a scene, and a map goes into one of their stories. Everyone starts with SFW, and turns on NSFW and Edge or hides single themes in the library itself. What is hidden there is not found here either. When this assistant searches the library, the chosen AI is told the names and lines it finds. To publish, the person presses “Publish something” there, picks a pen name and sees everything that will be readable first. A map is put there from the settings of the map, or goes along with its scene. With “Follow”, Find tells what is new from a creator, and nobody else sees whom one follows. Other people see the pen name, and whoever runs the server can see the account behind it. Published things can be read by the server, unlike private ones, and copies that were taken stay after it is withdrawn.",
  ai_services:
    "AI services are set up on the page “AI services”: an online service with a key, or a program on the person's own computer such as Ollama. “Add a service” lists the known ones, some with a monthly price such as RedPill, and Maple, which needs its own program on the same computer. Any other that speaks a common format works by its address. With “Use it for my stories” ticked there, its first model that writes becomes the usual one for stories. Whoever runs this InnKeeper may offer models too. A key stays in the person's browser, locked. “How it writes” beside a model sets things such as temperature and length. A story asks once before a new service may read it. If a service says that the credit is used up, only its own website can change that.",
  ai_jobs:
    "“Which AI does what” on the page “AI services” picks a model for each job: the one that writes the story, the scene director, the Scribe, which remembers and keeps the Ledger, this assistant, and the one that makes pictures. The scene director is not needed. The Scribe and this assistant use the story's model if nothing else is picked, and a small, cheap one is often enough for the Scribe. A story, or a character in it, can have another model on the page of the story. The model of this assistant can also be changed by pressing its name under the box here.",
  cost:
    "InnKeeper itself costs nothing. An AI service may charge for what it reads and writes. Each reply reads up to 16,000 tokens of the story, 24,000 if it is set to keep more in mind or 10,000 for less, unless another number is set, and long stories fill that. Every character who answers reads it anew. More replies after each message, a scene director, the Ledger, memory and a group that split up mean more requests. To save, use a cheap model for the Scribe, fewer replies after a message, or keep less in mind. The page “AI services” counts how much was used, and shows money or a limit where the service tells it. Nobody else sees that count.",
  privacy:
    "What the person writes is locked in their browser. Whoever runs this InnKeeper cannot read it in the database. An AI service reads what it is sent, because it has to answer. A model that is offered by this InnKeeper gets its requests through the server, which passes them on and does not store them. The server sees some things around the stories, such as how many there are and who plays with whom. Whoever runs it could change the program, so it takes some trust. Only the password, a passkey or the recovery code opens the stories. Whoever loses all of them cannot open them again, and nobody can help.",
  security:
    "“Security” is a page of the settings. It has the password, passkeys, a new recovery code, codes from a phone, where the person is signed in, and “Delete my account”. Whoever forgets their password gets a link for a new one: by email if the server can send it and the address was confirmed, or from whoever runs this InnKeeper. The person can switch such links off there. The link brings back the account, but the stories stay locked until the old password, a passkey or the recovery code opens them. “Save everything to a file” makes a locked copy of all that the person has, and brings one back. A copy opens with the password or recovery code of the day it was made, also after they were changed.",
  two_devices:
    "Everything is on each device where the person signs in. If the same thing was changed on two devices at once, a notice leads to “Changed in two places”, where they see both and choose. Without a connection, changes stay on the device and are sent later. If the space on the server is full, whoever runs it can give more, or the person deletes something.",
  what_to_expect:
    "How good a story gets depends on the model. With the smallest ones that run at home, characters begin to sound alike after about 40 messages: an event, a nudge or a message of one's own helps, or a larger model. Secrets can slip through, limits are no guarantee, and memory, lore and the Ledger can miss something. Nothing happens while the app is closed. It was tried in Chromium on a computer, and not yet on a real phone, in Safari or in Firefox. No text is blocked or scanned by InnKeeper, but an AI service has rules of its own.",
  server:
    "For whoever runs the server: it is one Docker project, which a program such as Arcane or Portainer starts from a compose file, behind a proxy with https. The first start shows a setup code in its log, and the rest happens in the browser. Users, invites, offered AI models, email and backups are on the admin's pages at /admin. “Sign-up” there can let anyone make an account, once the server can send email. Those people are visitors: the admin decides whether they may use the shared AI, publish, and how much they can store. “People” makes a visitor a member. An admin account cannot play, so they invite themselves for an ordinary one. An update is a redeploy with the latest images. The scene director, voices and Maple are optional helpers in the same file. The full guide is docs/install.md in InnKeeper's public repository. This assistant sees nothing of the admin's pages or of other accounts.",
  assistant: `${NAME} finds things of the person and of the library, opens pages, explains the app and drafts of characters, their traits, outfits, ties, scenes and lore, or changes to them. Somebody new comes whole, under a line on what was made up, with buttons for more. Once kept they are in the open story or the scene drafted with them, unless taken out. One yes lets it read a whole story or scene, but nothing hidden. In an open story it can change memories and the Ledger, set a mood and fill in missing ages. A change to people or lore there counts only there. It also drafts the map of any scene or story, voices, a level’s text or a note. Only “Keep” saves. Asked to delete, it shows a card, then the whole list. Only the person’s press deletes. It cannot publish, share, invite, spend money, or change passwords, keys or AI services, but it can open the page for it. The conversation is kept, locked, until “Start over” or until something in it is deleted. One about a story with others is not kept.`,
} as const;

export type Topic = keyof typeof TOPICS;

export const isTopic = (value: unknown): value is Topic =>
  typeof value === "string" && Object.hasOwn(TOPICS, value);

/** What each page is about. A new page does not build without a topic. */
export const TOPIC_OF: Readonly<Record<Screen["name"], Topic>> = {
  start: "stories",
  begin: "begin",
  new: "begin",
  bring: "bringing_in",
  play: "playing",
  write: "stories",
  map: "map",
  sceneMap: "map",
  together: "together",
  joined: "together",
  seat: "together",
  changed: "two_devices",
  collection: "collection",
  trash: "collection",
  somebody: "characters",
  change: "characters",
  mindmap: "ties",
  likes: "likes_and_limits",
  taste: "taste",
  tired: "taste",
  levels: "levels",
  close: "close",
  closeHere: "close",
  worth: "taste",
  share: "sharing",
  library: "library",
  services: "ai_services",
  settings: "security",
  security: "security",
  missing: "stories",
};

/** How words begin that lead to a topic, for models that cannot ask for one. */
const WORDS: Readonly<Record<Topic, readonly string[]>> = {
  begin: ["begin", "start", "first", "new here"],
  stories: ["story", "stories", "folder", "archive", "rename", "pin"],
  playing: ["play", "reply", "replies", "suggest", "ooc", "undo", "message"],
  turns: ["turn", "order", "director", "let them talk", "pause", "narrator", "sent"],
  characters: ["character", "persona", "section", "secret", "who reads"],
  ties: ["connect", "family", "relat", "lives", "mind map", "goes with"],
  changes_in_a_story: ["original", "version", "every story", "scribe", "only in this story"],
  lore: ["lore", "trigger", "world info", "importan"],
  events: ["event"],
  ledger: ["ledger", "wear", "cloth", "outfit", "health"],
  memory: ["memor", "remember", "forget", "forgot"],
  search: ["search", "find", "look for"],
  map: ["map", "3d", "place", "floor", "room"],
  together: ["friend", "together", "invite", "others", "multiplayer", "host", "join"],
  splitting_up: ["split", "elsewhere", "covered", "behind"],
  levels: ["level", "nsfw", "sfw", "edge", "author", "note", "context"],
  close: ["nsfw", "edge", "first move", "closer", "intima", "slow down", "pet name", "begin"],
  taste: ["taste", "enjoy", "tired", "bored", "not again", "phrase"],
  likes_and_limits: ["like", "limit", "wish", "hint", "want"],
  reading_aloud: ["voice", "aloud", "speak", "sound", "listen", "hear"],
  pictures: ["picture", "image", "paint", "portrait"],
  collection: ["collection", "lorebook", "scene", "delete", "trash", "bring back"],
  bringing_in: ["bring", "import", "export", "sillytavern", "card", "file", "save as"],
  sharing: ["share", "send", "link"],
  library: ["library", "publish", "nsfw", "sfw", "edge", "pen name"],
  ai_services: ["service", "key", "ollama", "openrouter", "redpill", "maple", "temperature", "computer"],
  ai_jobs: ["model", "which ai", "job", "keeper"],
  cost: ["cost", "token", "money", "pay", "price", "cheap", "credit", "expensive"],
  privacy: ["privacy", "private", "who can read", "see what i", "admin"],
  security: ["password", "passkey", "recovery", "sign", "account", "backup", "2fa", "email"],
  two_devices: ["device", "sync", "phone", "two places", "offline", "space"],
  what_to_expect: ["alike", "same", "repeat", "bad", "safari", "firefox", "block", "bug"],
  server: ["install", "docker", "arcane", "portainer", "server", "update", "admin"],
  assistant: ["you do", "can you", "help"],
};
const MOST_TOPICS = 3;

/** For a model without tools: what fits the question best, and what the open page is about. */
export function topicsFor(question: string, page: Screen["name"]): Topic[] {
  const text = ` ${question.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ")}`;
  const fit = (topic: Topic) => WORDS[topic].filter((word) => text.includes(` ${word}`)).length;
  const found = (Object.keys(WORDS) as Topic[])
    .filter((topic) => fit(topic) > 0)
    .sort((one, two) => fit(two) - fit(one));
  return [...new Set([...found.slice(0, MOST_TOPICS - 1), TOPIC_OF[page]])];
}
