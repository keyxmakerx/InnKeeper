import type { Piece } from "../../../protocol/Piece";
import type { Data } from "../../data";
import { redraw } from "../pictures.svelte";
import { whyNot } from "../story/words";
import { type Brought, FileProblem, readFile } from "./files";

/** What became of one file. */
export interface Result {
  file: string;
  /** Undefined if it was brought in. */
  problem?: string;
  brought?: Omit<Brought, "records" | "portrait">;
  /** The portrait stayed behind. */
  noPicture?: boolean;
}

const reasons: Record<string, string> = {
  too_big: "The file is too big.",
  bad_png: "The picture is damaged or not complete.",
  no_card_in_png: "There is no character in this picture. Some sites remove it when they show a card.",
  bad_json: "The file is damaged, or of a kind that InnKeeper does not read.",
  not_a_card: "It holds neither a character nor a lorebook.",
  not_a_lorebook: "It holds neither a character nor a lorebook.",
};

/** Brings in files one by one. What fails does not stop the others. */
export async function bringIn(
  data: Data,
  files: readonly File[],
  done: (result: Result) => void,
): Promise<void> {
  for (const file of files) {
    if (data.problem === "closed") return;
    done({ file: file.name, ...(await one(data, file)) });
  }
}

async function one(data: Data, file: File): Promise<Omit<Result, "file">> {
  let read: Brought;
  try {
    read = await readFile(file);
  } catch (error) {
    const known = error instanceof FileProblem;
    return { problem: known ? (reasons[error.message] ?? whyNot(error.message)) : "The file cannot be read." };
  }
  const { records, portrait, ...brought } = read;
  try {
    await data.saveAll(records);
  } catch {
    return { problem: "Your browser did not let InnKeeper keep it." };
  }
  if (!portrait) return { brought };
  try {
    const picture = await data.savePicture(portrait.record, await redraw(portrait.file));
    const piece = records.find(({ id }) => id === portrait.record)!.content as Piece;
    await data.save({ id: piece.id, collection: "character", content: { ...piece, picture } });
    return { brought };
  } catch {
    return { brought, noPicture: true };
  }
}
