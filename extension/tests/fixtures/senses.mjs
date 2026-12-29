// Invented definitions with stable ids in the dict:seq:hash shape.
const sense = (dict, seq, n, gloss, pos) => ({
  id: `${dict}:${seq}:${String(n).padStart(10, '0')}`, n, pos: [pos], gloss: [gloss], notes: [], misc: [], examples: [],
});
export const toru = Array.from({ length: 18 }, (_, i) => sense('jitendex', 1326980, i + 1, `to take, meaning ${i + 1}`, 'v5r'));
export const neko = [sense('jitendex', 1467640, 1, 'cat', 'n')];
export const kakeru = [1, 2, 3].map((n) => sense('jitendex', 1207610, n, `to hang ${n}`, 'v1'));
export const other = sense('user-0123456789ab', 42, 1, '手に持つ', '動');
export const SENSES = { '取る': toru, '猫': neko, '掛ける': kakeru };
export const getSenses = async ({ term }) => SENSES[term] ?? [];
export const TORU = 'ja:取る:とる';
export const NEKO = 'ja:猫:ねこ';
export const KAKERU = 'ja:掛ける:かける';
