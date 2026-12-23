import { webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import { beforeAll, beforeEach, expect, test } from "vitest";
import example from "../../../../crates/inn-vault/tests/together.json";
import { initSync } from "../../wasm/inn_wasm";
import { type Bytes, toBase64 } from "./bytes";
import { lockAllTabs } from "./lock";
import {
  closeVault,
  codeOf,
  counts,
  firstLink,
  firstLinkAlone,
  followChain,
  handOver,
  type Invite,
  inviteFinder,
  joinLink,
  Me,
  newPlayer,
  newStoryKey,
  nextLink,
  nextNumber,
  openAlone,
  openAsk,
  openClosing,
  openInvite,
  openPlayers,
  openRecord,
  openSharedPicture,
  openStory,
  ownId,
  type Player,
  type PlayerSecrets,
  readJoinLink,
  reportKey,
  reportPictureKey,
  saysYesTo,
  sealAlone,
  sealAsk,
  sealInvite,
  sealPlayers,
  sealRecord,
  sealRemoval,
  sealSharedPicture,
  type StoryKey,
  type Table,
  takeJoinFromAddress,
  takeOver,
  yesTo,
} from "./together";
import { OpenVault } from "./vault";

const unhex = (hex: string): Bytes => Uint8Array.from(Buffer.from(hex, "hex"));
const bytes = (words: string): Bytes => Uint8Array.from(Buffer.from(words));
const words = (content: Uint8Array) => Buffer.from(content).toString();
const damaged = { code: "damaged" };

/** Waits for all of them, so that none fails unheard. */
async function allDamaged(attempts: Promise<unknown>[]) {
  for (const end of await Promise.allSettled(attempts)) {
    expect(end).toMatchObject({ status: "rejected", reason: damaged });
  }
}

const { story, number } = example;
const key: StoryKey = { vault: example.vault, key: toBase64(unhex(example.vaultBytes)) };
const [host, tom, ann] = [example.host.me, example.tom.me, example.ann.me];
const table: Table = { story, host, players: [host, tom], number };
const first = { id: example.id, version: 1 };

let own: OpenVault;
let shared: OpenVault;
let asHost: Me;
let asTom: Me;
let asAnn: Me;

async function anyVault(): Promise<OpenVault> {
  const mac: HmacKeyGenParams = { name: "HMAC", hash: "SHA-256" };
  const browser = await crypto.subtle.generateKey(mac, false, ["sign"]);
  const how = { name: "AES-GCM", length: 256 };
  const session = await crypto.subtle.generateKey(how, false, ["wrapKey", "unwrapKey"]);
  return new OpenVault(crypto.randomUUID(), { browser, session });
}

beforeAll(() => {
  if (!crypto.subtle) Object.defineProperty(globalThis, "crypto", { value: webcrypto });
  initSync({ module: readFileSync("src/wasm/inn_wasm_bg.wasm") });
});
beforeEach(async () => {
  own = await anyVault();
  shared = await openStory(key, own);
  [asHost, asTom, asAnn] = await Promise.all(
    [example.host, example.tom, example.ann].map(({ me, secrets }) => Me.from(me, secrets, own)),
  ) as [Me, Me, Me];
});

const openFirst = (blob: Bytes, whose = table) => openRecord(shared, whose, "message", first, blob);
/** The next message of somebody, in its place. */
async function write(me: Me, link: string, what: string, by = number) {
  const mine = await ownId(me);
  const blob = await sealRecord(
    shared,
    me,
    story,
    "message",
    { own: mine, version: 1, link, number: by },
    bytes(what),
  );
  return { ...mine, version: 1, blob };
}

test("opens the fixed examples", async () => {
  expect(await inviteFinder(example.link)).toBe(example.find);
  const invite = await openInvite(example.link, unhex(example.invite));
  expect(invite).toEqual({ story, host, until: number, about: example.about });

  const ask = await openAsk(asHost, story, example.link, unhex(example.ask));
  expect(ask).toEqual({ player: tom, name: "Tom", about: example.about });
  expect(await codeOf(example.link, story, host, tom, "Tom")).toBe(example.code);
  expect(await takeOver(asTom, story, key.vault, host, unhex(example.handOver))).toEqual({
    key,
    number,
  });

  expect(await ownId(asTom, example.seed)).toEqual({ id: example.id, random: example.random });
  expect(await firstLink(story, key.vault)).toBe(example.firstLink);
  expect(await nextLink(example.firstLink, example.id)).toBe(example.nextLink);
  expect(await firstLinkAlone(story, tom.player, tom.player)).toBe(example.firstLinkAlone);

  const read = await openFirst(unhex(example.message));
  expect(words(read.content)).toBe(example.words);
  expect(read).toMatchObject({
    author: tom.player,
    removed: false,
    random: example.random,
    link: example.firstLink,
    number,
  });
  expect(await reportKey(shared, first, unhex(example.message))).toBe(
    toBase64(unhex(example.recordBytes)),
  );
  const gone = { id: example.id, version: 2 };
  expect(
    await openRecord(shared, table, "message", gone, unhex(example.removal)),
  ).toMatchObject({ author: host.player, removed: true });
  const alone = unhex(example.alone);
  expect(
    words((await openAlone(asHost, table, tom.player, "persona", first, alone)).content),
  ).toBe(example.words);

  const { list, seen } = await openPlayers(shared, story, host, unhex(example.list));
  expect(list).toMatchObject({ number, closing: null, players: [host, tom], holds: false });
  expect(seen).toEqual({ number, hash: example.listHash });
  const parts = [{ id: example.closingId, blob: unhex(example.closing) }];
  const closing = await openClosing(shared, story, host, example.closingHash, parts);
  expect(closing).toMatchObject({ link: example.nextLink, before: null, table });
  expect(await closing.holds(first, unhex(example.message), read)).toBe(true);
});

test("refuses what opens and is not signed for this", async () => {
  for (const [name, blob] of Object.entries(example.refused.invite)) {
    await expect(openInvite(example.link, unhex(blob)), name).rejects.toMatchObject(damaged);
  }
  for (const [name, blob] of Object.entries(example.refused.ask)) {
    await expect(openAsk(asHost, story, example.link, unhex(blob)), name).rejects.toMatchObject(
      damaged,
    );
  }
  for (const [name, blob] of Object.entries(example.refused.handOver)) {
    await expect(
      takeOver(asTom, story, key.vault, host, unhex(blob)),
      name,
    ).rejects.toMatchObject(damaged);
  }
  const everybody = { ...table, players: [host, tom, ann] };
  for (const [name, blob] of Object.entries(example.refused.message)) {
    await expect(openFirst(unhex(blob), everybody), name).rejects.toMatchObject(damaged);
  }
});

test("somebody new comes in, from the link to the key", async () => {
  const made = { host: await newPlayer(), guest: await newPlayer() };
  const me = await Me.from(made.host.me, made.host.secrets, own);
  const { link, findHash, blob } = await sealInvite(me, { story, until: number, about: {} });
  const find = Buffer.from(await inviteFinder(link), "base64");
  const digest = await crypto.subtle.digest("SHA-256", Uint8Array.from(find));
  expect(toBase64(new Uint8Array(digest))).toBe(findHash);
  expect(words(blob)).not.toContain(made.host.me.signing);

  const guest = await Me.from(made.guest.me, made.guest.secrets, own);
  const invite = await openInvite(link, blob);
  const ask = await sealAsk(guest, link, invite, { name: "Ann", about: { yes: true } });
  const asked = await openAsk(me, story, link, ask);
  expect(asked).toEqual({ player: made.guest.me, name: "Ann", about: { yes: true } });
  expect(await codeOf(link, story, invite.host, guest.player, "Ann")).toBe(
    await codeOf(link, story, me.player, asked.player, asked.name),
  );
  // Only the host reads who asks, not whoever else has the link.
  await expect(openAsk(asAnn, story, link, ask)).rejects.toMatchObject(damaged);

  const next = newStoryKey();
  const handed = await handOver(me, story, next, number, asked.player);
  expect(handed.length).toBe(95 + 256);
  expect(await takeOver(guest, story, next.vault, invite.host, handed)).toEqual({
    key: next,
    number,
  });
  // Not for another vault, another story, or somebody else.
  await allDamaged([
    takeOver(guest, story, key.vault, invite.host, handed),
    takeOver(guest, key.vault, next.vault, invite.host, handed),
    takeOver(guest, story, next.vault, ann, handed),
    takeOver(asTom, story, next.vault, invite.host, handed),
  ]);
});

test("the code changes with everything that it stands for", async () => {
  const other = (await sealInvite(asHost, { story, until: number, about: {} })).link;
  const codes = await Promise.all([
    codeOf(example.link, story, host, tom, "Tom"),
    codeOf(other, story, host, tom, "Tom"),
    codeOf(example.link, key.vault, host, tom, "Tom"),
    codeOf(example.link, story, { ...host, receiving: ann.receiving }, tom, "Tom"),
    codeOf(example.link, story, ann, tom, "Tom"),
    codeOf(example.link, story, host, { ...tom, receiving: ann.receiving }, "Tom"),
    codeOf(example.link, story, host, { ...tom, signing: ann.signing }, "Tom"),
    codeOf(example.link, story, host, { ...tom, player: ann.player }, "Tom"),
    codeOf(example.link, story, host, tom, "Tim"),
  ]);
  expect(new Set(codes).size).toBe(codes.length);
  for (const code of codes) expect(`${code}-`).toMatch(/^([\dA-HJKMNP-TV-Z]{4}-){3}$/);
});

test("altered and cut blobs are refused", async () => {
  const openers: [string, (blob: Bytes) => Promise<unknown>][] = [
    [example.invite, (blob) => openInvite(example.link, blob)],
    [example.ask, (blob) => openAsk(asHost, story, example.link, blob)],
    [example.handOver, (blob) => takeOver(asTom, story, key.vault, host, blob)],
    [example.alone, (blob) => openAlone(asHost, table, tom.player, "persona", first, blob)],
  ];
  for (const [hex, open] of openers) {
    const good = unhex(hex);
    await open(good);
    for (const at of [1, 2, 40, 70, good.length - 1]) {
      const changed = good.slice();
      changed[at]! ^= 1;
      await expect(open(changed), `${at}`).rejects.toMatchObject(damaged);
    }
    for (const other of [good.slice(0, 0), good.slice(0, 60), good.slice(0, -1)]) {
      await expect(open(other)).rejects.toMatchObject(damaged);
    }
    const newer = good.slice();
    newer[0] = 0x7f;
    await expect(open(newer)).rejects.toMatchObject({ code: "unsupported" });
  }
});

test("only who may write something is believed", async () => {
  const link = example.firstLink;
  const mine = await ownId(asTom);
  const as = { own: mine, version: 1, link, number };
  const place = { id: mine.id, version: 1 };
  // A player cannot write what the AI and the host say.
  const ledger = await sealRecord(shared, asTom, story, "ledger", as, bytes("rich"));
  await expect(openRecord(shared, table, "ledger", place, ledger)).rejects.toMatchObject(damaged);
  // Somebody who is not on the list, any more or yet.
  const theirs = await write(asAnn, link, "Hello");
  await expect(
    openRecord(shared, table, "message", theirs, theirs.blob),
  ).rejects.toMatchObject(damaged);
  // An author who knows more than this browser, or says so. Who it was is told only if
  // they signed it.
  for (const [me, author] of [
    [asTom, tom.player],
    [asHost, host.player],
    [asAnn, undefined],
  ] as const) {
    const later = await write(me, link, "Hello", number + 1);
    await expect(
      openRecord(shared, table, "message", later, later.blob),
    ).rejects.toMatchObject({ code: "newer_list", author });
  }
  const loud = { ...(await ownId(asHost)), version: 1 };
  const forged = await Me.from({ ...ann, player: host.player }, example.ann.secrets, own);
  const said = { own: loud, version: 1, link, number: number + 1 };
  const blob = await sealRecord(shared, forged, story, "message", said, bytes("Hello"));
  await expect(openRecord(shared, table, "message", loud, blob)).rejects.toMatchObject(damaged);

  // One player cannot remove what another wrote. The host can, and the author.
  const remove = (me: Me, random?: string) =>
    sealRemoval(shared, me, story, "message", { id: mine.id, version: 2, random, link, number });
  const second = { id: mine.id, version: 2 };
  const all = { ...table, players: [host, tom, ann] };
  for (const [me, random, fine] of [
    [asAnn, undefined, false],
    [asAnn, mine.random, false],
    [asTom, undefined, false],
    [asTom, mine.random, true],
    [asHost, undefined, true],
  ] as const) {
    const read = openRecord(shared, all, "message", second, await remove(me, random));
    if (fine) expect(await read).toMatchObject({ removed: true, author: me.player.player });
    else await expect(read).rejects.toMatchObject(damaged);
  }
});

test("removed is final", () => {
  const gone = { version: 2, removed: true };
  for (const later of [2, 3, 9]) {
    const back = { version: later, removed: false };
    expect(counts(gone, back)).toBe(gone);
    expect(counts(back, gone)).toBe(gone);
  }
  const [old, changed] = [{ version: 1, removed: false }, { version: 2, removed: false }];
  expect(counts(old, changed)).toBe(changed);
  expect(counts(changed, old)).toBe(changed);
});

test("what is for one player opens for two and nobody else", async () => {
  const mine = await ownId(asTom);
  const as = {
    own: mine,
    version: 1,
    link: await firstLinkAlone(story, tom.player, tom.player),
    number,
  };
  const place = { id: mine.id, version: 1 };
  const all = { ...table, players: [host, tom, ann] };
  const blobs = await sealAlone(asTom, table, tom, "persona", as, bytes("Afraid of the dark"));
  for (const [me, blob] of [[asTom, blobs.player], [asHost, blobs.host]] as const) {
    const read = await openAlone(me, all, tom.player, "persona", place, blob);
    expect(words(read.content)).toBe("Afraid of the dark");
  }
  await allDamaged([
    openAlone(asAnn, all, tom.player, "persona", place, blobs.player),
    openAlone(asHost, all, ann.player, "persona", place, blobs.host),
    openAlone(asHost, all, tom.player, "notes", place, blobs.host),
    openAlone(asHost, { ...all, players: [host, ann] }, tom.player, "persona", place, blobs.host),
  ]);
  // Tom cannot write as if the host had.
  const notes = await sealAlone(asTom, table, tom, "notes", as, bytes("You are king"));
  await expect(
    openAlone(asTom, all, tom.player, "notes", place, notes.player),
  ).rejects.toMatchObject(damaged);
  const gone = await sealAlone(asTom, table, tom, "persona", { ...as, version: 2 }, "removed");
  expect(
    await openAlone(asHost, all, tom.player, "persona", { ...place, version: 2 }, gone.host),
  ).toMatchObject({ removed: true });
});

test("the list of players only goes forward", async () => {
  const say = { closing: null, service: "A model on this server", holds: false };
  const seal = (at: number, players: Player[], more = {}) =>
    sealPlayers(shared, asHost, story, { number: at, ...say, players, ...more });
  const one = await seal(number, [host, tom]);
  const two = await seal(number + 1, [host, tom, ann]);
  const twin = await seal(number + 1, [host, tom, ann], { service: "Another one" });
  const read = (blob: Bytes, last = two.seen) => openPlayers(shared, story, host, blob, last);
  expect((await read(two.blob, one.seen)).table.players).toHaveLength(3);
  expect((await read(two.blob)).seen).toEqual(two.seen);
  await expect(read(one.blob)).rejects.toMatchObject({ code: "old_list" });
  await expect(read(twin.blob)).rejects.toMatchObject({ code: "two_lists" });

  // Not signed by the host that this browser trusts, or for another story.
  const other = { ...say, number: number + 2, players: [ann, tom] };
  const forged = await sealPlayers(shared, asAnn, story, other);
  await expect(read(forged.blob)).rejects.toMatchObject(damaged);
  await expect(
    openPlayers(shared, key.vault, host, two.blob),
  ).rejects.toMatchObject(damaged);
  for (const players of [[tom], [host, tom, tom], [host, { ...tom, player: ann.player }, tom]]) {
    await expect(seal(number + 2, players)).rejects.toMatchObject(damaged);
  }
  await expect(seal(2 ** 53, [host])).rejects.toMatchObject(damaged);

  expect(nextNumber(5, 9)).toBe(9);
  expect(nextNumber(9, 5)).toBe(10);
});

test("a yes counts for one service and statement, and not from before they were asked", () => {
  const said = { service: "A model on this server", holds: false };
  const yes = yesTo({ number, ...said });
  // It stays good when somebody comes in and the list gets a higher number.
  expect(saysYesTo(yes, { since: number, ...said })).toBe(true);
  expect(saysYesTo(yesTo({ number: number + 5, ...said }), { since: number, ...said })).toBe(true);
  expect(saysYesTo(yes, { since: number + 1, ...said })).toBe(false);
  expect(saysYesTo(yes, { since: number, ...said, service: "Another one" })).toBe(false);
  expect(saysYesTo(yes, { since: number, ...said, holds: true })).toBe(false);
  expect(() => saysYesTo(bytes('{"number":1}'), { since: 1, ...said })).toThrow("damaged");
});

test("the chain tells what is missing from what is wrong", async () => {
  const start = await firstLink(story, key.vault);
  const messages: { id: string; link?: string }[] = [];
  let link = start;
  for (let at = 0; at < 6; at += 1) {
    const id = crypto.randomUUID();
    messages.push({ id, link });
    link = await nextLink(link, id);
  }
  const fine = { gaps: [], odd: [], cut: false };
  const ids = messages.map(({ id }) => id);
  expect(await followChain(start, messages, link)).toEqual({ link, ...fine });
  expect(await followChain(start, [])).toEqual({ link: start, ...fine });

  // Ones that do not open keep their place, the newest too.
  const unread = messages.map((one, at) => (at === 2 || at === 5 ? { id: one.id } : one));
  expect(await followChain(start, unread, link)).toEqual({ link, ...fine });

  const without = (gone: number) => messages.filter((_, at) => at !== gone);
  for (const gone of [0, 2, 4]) {
    const followed = await followChain(start, without(gone), link);
    expect(followed).toMatchObject({ ...fine, gaps: [ids[gone + 1]] });
    // One goes on with what one has, so that the others notice too.
    expect(followed.link).not.toBe(link);
  }
  expect(await followChain(start, without(4))).toMatchObject({ ...fine, gaps: [ids[5]] });
  expect(await followChain(start, without(5), link)).toMatchObject({ ...fine, cut: true });
  // Nobody can tell yet without a closing.
  expect(await followChain(start, without(5))).toMatchObject(fine);
  // Two gaps are two marks.
  const twice = messages.filter((_, at) => at !== 1 && at !== 3);
  expect((await followChain(start, twice, link)).gaps).toEqual([ids[2], ids[4]]);

  // One player's nonsense is marked at that one, and worries nobody else.
  const wrong = messages.map((one, at) => (at === 3 ? { id: one.id, link: start } : one));
  expect(await followChain(start, wrong, link)).toEqual({ link, ...fine, odd: [ids[3]] });
  const atTheEnd = messages.map((one, at) => (at === 5 ? { id: one.id, link: start } : one));
  expect(await followChain(start, atTheEnd, link)).toEqual({ link, ...fine, odd: [ids[5]] });
  // The same where something is missing before it.
  const both = wrong.filter((_, at) => at !== 1);
  expect(await followChain(start, both, link)).toMatchObject({ gaps: [ids[2]], odd: [ids[3]] });

  const swapped = [messages[0]!, messages[2]!, messages[1]!, ...messages.slice(3)];
  expect((await followChain(start, swapped, link)).gaps).not.toEqual([]);
});

test("two messages that agree cannot hide a third", async () => {
  const start = await firstLink(story, key.vault);
  const all: { id: string; link: string }[] = [];
  const add = async (seen = all) => {
    const { link } = await followChain(start, seen);
    all.push({ id: crypto.randomUUID(), link });
  };
  await add();
  await add();
  await add();
  const hidden = all[2]!;
  const annSees = () => all.filter((one) => one !== hidden);
  // The server keeps the third from Ann, and Tom writes twice as if it did not exist.
  await add(annSees());
  await add(annSees());
  expect(await followChain(start, annSees())).toMatchObject({ gaps: [], odd: [] });
  // Whoever has all of them goes on with all of them, so Ann learns of it.
  await add();
  const honest = all[5]!;
  expect((await followChain(start, annSees())).gaps).toEqual([honest.id]);
  const { link: end } = await followChain(start, all);
  expect(await followChain(start, all, end)).toMatchObject({ link: end, cut: false });
  const ann = await followChain(start, annSees(), end);
  expect(ann.cut || ann.gaps.length > 0).toBe(true);
  // And before anybody writes after it, the closing tells her.
  const five = all.slice(0, 5);
  const { link: then } = await followChain(start, five);
  const early = five.filter((one) => one !== hidden);
  expect(await followChain(start, early, then)).toMatchObject({ cut: true });

  // Changing the links of old messages changes nothing for those who write now.
  const changed = all.map((one, at) =>
    at === 3 || at === 4 ? { ...one, link: hidden.link } : one,
  );
  expect((await followChain(start, changed)).link).toBe(end);
});

test("after the end of a vault nothing comes into it", async () => {
  const link = example.firstLink;
  const kept = await write(asTom, link, "Tom was here");
  const next = await nextLink(link, kept.id);
  const all = [kept, kept, kept];
  const { parts, hash } = await closeVault(shared, asHost, table, next, null, all, 2);
  expect(parts).toHaveLength(2);
  const open = (some = parts, named = hash) => openClosing(shared, story, host, named, some);
  const closing = await open();
  expect(closing.table.players).toEqual([host, tom]);

  const read = (one: { id: string; version: number; blob: Bytes }) =>
    openRecord(shared, closing.table, "message", one, one.blob);
  expect(await closing.holds(kept, kept.blob, await read(kept))).toBe(true);
  expect(closing.missing([kept.id])).toEqual([]);
  expect(closing.missing([])).toEqual([kept.id]);
  // Tom still has the key, and somebody puts this into the database for him.
  const late = await write(asTom, next, "Tom is still here");
  expect(await closing.holds(late, late.blob, await read(late))).toBe(false);
  const changed = { ...kept, version: 2 };
  changed.blob = await sealRecord(
    shared,
    asTom,
    story,
    "message",
    { own: kept, version: 2, link, number },
    bytes("Tom was never here"),
  );
  expect(await closing.holds(changed, changed.blob, await read(changed))).toBe(false);
  // The same words with a new seal are not what was there either.
  const again = await sealRecord(
    shared,
    asTom,
    story,
    "message",
    { own: kept, version: 1, link, number },
    bytes("Tom was here"),
  );
  expect(await closing.holds(kept, again, await read({ ...kept, blob: again }))).toBe(false);
  // Taking away is still possible.
  const gone = { ...kept, version: 2 };
  gone.blob = await sealRemoval(shared, asTom, story, "message", { ...gone, link, number });
  expect(await closing.holds(gone, gone.blob, await read(gone))).toBe(true);

  // Held back, cut, in another order, another one, or not the host's.
  const other = await closeVault(shared, asHost, table, next, null, []);
  const toms = await closeVault(shared, asTom, table, next, null, [kept, late]);
  await allDamaged([
    open([]),
    open(parts.slice(0, 1)),
    open([parts[1]!, parts[0]!]),
    open(other.parts),
    open(toms.parts, toms.hash),
  ]);
});

test("a picture opens only if a record names exactly this one", async () => {
  const id = crypto.randomUUID();
  const one = await sealSharedPicture(shared, id, bytes("a harbour"));
  const two = await sealSharedPicture(shared, id, bytes("another harbour"));
  expect(words(await openSharedPicture(shared, id, one.hash, one.blob))).toBe("a harbour");
  await expect(openSharedPicture(shared, id, one.hash, two.blob)).rejects.toMatchObject(damaged);
  // The same for a report, where each has a key of its own.
  const keys = [
    await reportPictureKey(shared, id, one.hash, one.blob),
    await reportPictureKey(shared, id, two.hash, two.blob),
  ];
  expect(new Set([...keys, key.key]).size).toBe(3);
  await expect(reportPictureKey(shared, id, one.hash, two.blob)).rejects.toMatchObject(damaged);
});

test("a report's key is given for messages of shared stories only", async () => {
  const place = { collection: "message", id: example.id, parent: null, version: 1 } as const;
  const blob = await own.seal(place, bytes("mine"));
  await expect(own.recordKey(place, blob)).rejects.toThrow("Only messages");
  await expect(
    reportKey(shared, { ...first, version: 2 }, unhex(example.message)),
  ).rejects.toMatchObject(damaged);
  await expect(reportKey(own, first, unhex(example.message))).rejects.toMatchObject({
    code: "other_vault",
  });
});

test("the keys go when one's own vault locks", async () => {
  lockAllTabs([own.id]);
  expect(asTom.locked && shared.locked).toBe(true);
  await expect(ownId(asTom, "seed")).rejects.toMatchObject({ code: "locked" });
  await expect(write(asTom, example.firstLink, "Hello")).rejects.toMatchObject({ code: "locked" });
  await expect(
    takeOver(asTom, story, key.vault, host, unhex(example.handOver)),
  ).rejects.toMatchObject({ code: "locked" });
  await expect(Me.from(tom, example.tom.secrets, own)).rejects.toMatchObject({ code: "locked" });
  const broken: PlayerSecrets = { ...example.tom.secrets, ids: "" };
  await expect(Me.from(tom, broken, await anyVault())).rejects.toMatchObject(damaged);
});

test("a link carries everything after the #, and leaves the address bar", () => {
  const link = joinLink("https://inn.example", example.link);
  expect(link).toBe(`https://inn.example/#join=${example.link}`);
  expect(readJoinLink(` ${link}\n`)).toBe(example.link);
  for (const wrong of ["", "https://inn.example/", link.slice(0, -1), `${link}A`]) {
    expect(readJoinLink(wrong), wrong).toBeUndefined();
  }
  const before = history.length;
  history.replaceState(null, "", `/?from=tests#join=${example.link}`);
  expect(takeJoinFromAddress()).toBe(example.link);
  expect(location.href).not.toContain("join");
  expect(history.length).toBe(before);
  history.replaceState(null, "", "/#join=broken");
  expect(takeJoinFromAddress()).toBeUndefined();
  expect(location.hash).toBe("");
});

test("an invite with other keys than the link names is refused", async () => {
  // Whoever has seen the link can lock an invite with it, and not sign for the host.
  const mine = await sealInvite(asAnn, { story, until: number, about: {} });
  const mixed = `${mine.link.slice(0, 42)}${example.link.slice(42)}`;
  await expect(openInvite(mixed, mine.blob)).rejects.toMatchObject(damaged);
  const fine: Invite = await openInvite(mine.link, mine.blob);
  expect(fine.host).toEqual(ann);
});
