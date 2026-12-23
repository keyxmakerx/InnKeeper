/** So many pictures in a row have to come late before anything is done about it. */
const enough = 24;
/** Slower than this, a map no longer follows the finger. */
const late = 1000 / 18;
/** After a pause this long nothing was moving, so it says nothing about how fast the device is. */
const pause = 400;

/**
 * Whether a device draws too slowly. Call it with the time whenever a picture
 * is drawn. It says yes once most of the last ones came late, and then begins anew.
 */
export function pacer(): (now: number) => boolean {
  let last = -Infinity;
  let gaps: number[] = [];
  return (now) => {
    const gap = now - last;
    last = now;
    if (gap > pause) {
      gaps = [];
      return false;
    }
    gaps = [...gaps.slice(1 - enough), gap];
    if (gaps.length < enough || gaps.filter((one) => one > late).length <= enough / 2) return false;
    gaps = [];
    return true;
  };
}
