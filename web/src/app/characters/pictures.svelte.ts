import { SvelteMap } from "svelte/reactivity";
import type { Data } from "../data";

const LONGEST_SIDE = 1600;

/** Thrown when a file is not a picture that this browser can read. */
export class NotAPicture extends Error {}

/**
 * Draws a picture anew, no larger than needed. That leaves out everything a
 * photo carries besides, such as where it was taken.
 */
export async function redraw(file: Blob, longest = LONGEST_SIDE): Promise<Uint8Array> {
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new NotAPicture();
  });
  const scale = Math.min(1, longest / Math.max(bitmap.width, bitmap.height));
  const canvas = new OffscreenCanvas(
    Math.max(1, Math.round(bitmap.width * scale)),
    Math.max(1, Math.round(bitmap.height * scale)),
  );
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  // A browser that cannot write WebP gives a PNG.
  const blob = await canvas.convertToBlob({ type: "image/webp", quality: 0.86 });
  return new Uint8Array(await blob.arrayBuffer());
}

/** A saved picture as a PNG, the one kind that can hold a character. */
export async function asPng(picture: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  const bitmap = await createImageBitmap(new Blob([picture]));
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
  bitmap.close();
  return new Uint8Array(await (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer());
}

/** Decrypts pictures when they are wanted, and lets go of them together. */
export class Pictures {
  private readonly urls = new SvelteMap<string, string>();
  private readonly asked = new Set<string>();
  private closed = false;

  constructor(private readonly data: Data) {}

  /** Undefined until it is there. */
  get(id: string | null): string | undefined {
    return id === null ? undefined : this.urls.get(id);
  }

  want(id: string | null): void {
    if (id === null || this.asked.has(id)) return;
    this.asked.add(id);
    this.data.loadPicture(id).then(
      (bytes) => {
        if (!this.closed) this.urls.set(id, URL.createObjectURL(new Blob([bytes])));
      },
      // Without a connection. The page shows a stand-in, and asks again later.
      () => this.asked.delete(id),
    );
  }

  close(): void {
    this.closed = true;
    for (const url of this.urls.values()) URL.revokeObjectURL(url);
    this.urls.clear();
  }
}
