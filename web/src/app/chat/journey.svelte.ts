/** Where somebody chose to go on the page of the map. The story takes it from here
 * at once, because the name of a place is part of what the user wrote. */
let wanted = $state.raw<{ story: string; place: string }>();

export const journey = {
  begin(story: string, place: string): void {
    wanted = { story, place };
  },
  /** The place for this story, once. */
  take(story: string): string | undefined {
    const place = wanted?.story === story ? wanted.place : undefined;
    wanted = undefined;
    return place;
  },
};
