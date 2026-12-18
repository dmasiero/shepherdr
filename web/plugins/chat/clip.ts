// The plus menu is Photos and Files (fork: and Scan) on a phone or tablet. A picture on the clipboard goes in the way any paste does
// (long-press the box and Paste, or the keyboard): Shepherdr never reads the clipboard itself.

/** a pointer that is a finger: a phone or a tablet, where the plus menu is */
export const touch = () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches
/** fork: (Pick several photos at once) an iPhone or iPad, in any browser (all are WebKit there). iPadOS Safari calls itself a Mac, so a
 *  "Mac" with touch points is an iPad: no Mac has a touch screen. */
export function appleTouch(nav: Pick<Navigator, 'userAgent' | 'platform' | 'maxTouchPoints'> | undefined = typeof navigator === 'undefined' ? undefined : navigator): boolean {
  if (!nav) return false
  return /iPhone|iPad|iPod/.test(nav.userAgent) || (/^Mac/.test(nav.platform) && nav.maxTouchPoints > 1)
}
/** fork: (Pick several photos at once) what the Files row takes on an iPhone or iPad: any file. WebKit shows its own menu (Photo
 *  Library, Take Photo, Choose Files) for an input that can take pictures from the library, which one without `accept`
 *  does; this type is "any file's bytes", no picture type, so the file browser opens at once, and every file in it, a
 *  picture too, can still be picked. Should an iOS read it otherwise, its menu is back, nothing else. */
export const ANY_FILE = 'application/octet-stream'
/** a mouse or trackpad as the main pointer: a desktop (a phone's or tablet's is a finger) */
export const fineOnly = () => typeof matchMedia === 'function' && matchMedia('(pointer: fine)').matches
