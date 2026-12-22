import { toBase64 } from "../../app/vault/bytes";
import { openShare } from "../../app/vault/share";
import type { LibraryItem } from "../../protocol/LibraryItem";
import type { ReportedMessages } from "../../protocol/ReportedMessages";
import type { TogetherAuthor } from "../../protocol/TogetherAuthor";
import * as api from "../api";
import { day } from "../words";
import { readingOf } from "./copy";
import { linesOf, textsOf } from "./everything";
import { drawable, readPicture } from "./picture";
import type { Reading } from "./Reading.svelte";

const SECRET_BYTES = 32;

export async function itemReading(id: string): Promise<Reading> {
  const item: LibraryItem = await api.libraryItem(id);
  const { name, summary, tags, themes, creator, revision } = item.entry;
  const changes = item.revisions.map(({ day: when, note }) => ({ day: day(when), note }));
  const lines = [
    ...linesOf({ name, summary, creator: creator.name, themes, tags, changes }, "In the list"),
    ...linesOf(item.story, "What readers get"),
  ];
  return {
    title: name,
    revision,
    texts: textsOf(lines),
    lines,
    pictures: item.pictures.map((one) => async () =>
      drawable(readPicture(await api.libraryPicture(one))),
    ),
  };
}

const WRITTEN: Record<TogetherAuthor, string> = {
  person: "Marked as written by a person",
  ai: "Marked as written by the AI",
  ai_changed: "Marked as written by the AI and changed by the host",
};

/** The server knows who sent each message. The rest is only what the sender's
    browser said. */
export async function messagesReading(
  { report, messages }: ReportedMessages,
  who: (account: string | null) => string,
): Promise<Reading> {
  const contents = new Map((await api.readMessages(report)).map((one) => [one.id, one]));
  const pictures: Reading["pictures"] = [];
  const lines = messages.flatMap(({ id, account, sent_day, picture, picture_left_out }) => {
    const content = contents.get(id);
    if (!content) return [];
    const { name, text, written_by, names_another, unreadable } = content;
    const said: Record<string, string> = {
      ...(unreadable && {
        Warning:
          "InnKeeper does not make or show such a message. Here is everything that was sent.",
      }),
      Name: name ?? "It has none.",
      Message: text,
      "Who wrote it": written_by ? `${WRITTEN[written_by]}.` : "It does not say.",
    };
    if (names_another) {
      said["Does not fit"] = "It claims to be from another player. The account above is the right one.";
    }
    if (picture) {
      said.Picture = `Number ${pictures.length}`;
      pictures.push(async () => drawable(readPicture(await api.messagePicture(id))));
    }
    if (picture_left_out) {
      said.Picture = "One was reported too, but there was no room to keep it.";
    }
    return linesOf(said, `${who(account)}, ${day(sent_day)}`);
  });
  return { title: "Messages from a shared story", lines, pictures };
}

/** Unlocks the copy in this browser. Throws `VaultError` if it is damaged. */
export async function shareReading(id: string): Promise<Reading> {
  const both = await api.readShare(id);
  const secret = toBase64(both.subarray(0, SECRET_BYTES))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
  return readingOf(await openShare(secret, both.subarray(SECRET_BYTES)));
}
