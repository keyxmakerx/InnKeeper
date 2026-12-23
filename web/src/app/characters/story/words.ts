const reasons: Record<string, string> = {
  no_name: "It needs a name first.",
  too_long: "One of the texts is too long.",
  too_many: "There are too many of something, such as sections or words.",
  too_big: "All its texts together are too long.",
  not_one_line: "The name or the line under it has a line break in it.",
  closed: "It was changed on another device, and that does not open here. Loading this page again may help.",
  hidden: "It holds characters that nobody can see.",
};

/** What to tell someone whose change cannot be saved as it is. */
export const whyNot = (code: string): string =>
  reasons[code] ?? "Something in it cannot be saved. Undo the last change to go on.";
