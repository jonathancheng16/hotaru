/** Where the popup goes. Pure geometry. */

/**
 * The popup never covers the word: it goes above or below it (beside it for vertical text) and gets
 * shorter if there is not enough room.
 * @param {{left:number,top:number,right:number,bottom:number}} word
 * @param {{width:number,height:number}} size  natural size of the popup
 * @param {{width:number,height:number}} view
 * @returns {{left:number, top:number, maxHeight:number, side:'above'|'below'|'left'|'right'}}
 */
export function place(word, size, view, { gap = 8, margin = 8, vertical = false, prefer = 'above' } = {}) {
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(v, Math.max(lo, hi)));
  const width = Math.min(size.width, view.width - 2 * margin);
  if (vertical) {
    const roomRight = view.width - margin - gap - word.right;
    const roomLeft = word.left - gap - margin;
    if (Math.max(roomRight, roomLeft) >= width) {
      const side = roomRight >= width ? 'right' : 'left';
      const maxHeight = Math.min(size.height, view.height - 2 * margin);
      return {
        side, maxHeight,
        left: side === 'right' ? word.right + gap : word.left - gap - width,
        top: clamp(word.top, margin, view.height - margin - maxHeight),
      };
    }
  }
  const above = word.top - gap - margin;
  const below = view.height - margin - gap - word.bottom;
  const first = prefer === 'below' ? 'below' : 'above';
  const room = { above, below };
  const other = first === 'above' ? 'below' : 'above';
  const side = room[first] >= size.height ? first : room[other] >= size.height ? other : above >= below ? 'above' : 'below';
  const maxHeight = Math.max(80, Math.min(size.height, room[side]));
  return {
    side, maxHeight,
    left: clamp(word.left - 14, margin, view.width - margin - width),
    top: side === 'above' ? word.top - gap - maxHeight : word.bottom + gap,
  };
}

/** Is the pointer on its way from the word to the popup? Then words in between should not replace it. */
export function headingTo(rect, from, to) {
  if (!rect || !from) return false;
  const dist = (p) => Math.hypot(Math.max(rect.left - p.x, 0, p.x - rect.right), Math.max(rect.top - p.y, 0, p.y - rect.bottom));
  return dist(to) < dist(from) - 0.5;
}
