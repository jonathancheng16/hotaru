/**
 * Colours and type shared by the popup, overlay, settings and toolbar panel.
 * Name of the look: "plum dusk": violet-grey surfaces, one plum-blossom accent for actions, and four
 * status colours that mean the same thing everywhere (new, tracking, in flashcards, known).
 */
export const JA_SANS = '"Hiragino Sans","Hiragino Kaku Gothic ProN","Yu Gothic UI","Noto Sans JP","Noto Sans CJK JP",Meiryo';
export const JA_SERIF = '"Hiragino Mincho ProN","Yu Mincho","Noto Serif JP","Noto Serif CJK JP",serif';

const dark = `
  color-scheme: dark;
  --bg:#211e28; --surface:#2a2633; --raised:#363141; --sunken:#1b1821;
  --line:rgba(238,230,247,.10); --line-strong:rgba(238,230,247,.20);
  --text:#eee8f2; --muted:#b9afc4; --faint:#9a90a7;
  --accent:#efabc3; --accent-strong:#f6c3d4; --accent-soft:rgba(239,171,195,.14); --accent-line:rgba(239,171,195,.42); --accent-ink:#331522;
  --new:#94b8f2; --tracking:#e8c079; --cards:#8ed0b1; --known:#a79db3; --danger:#f59a8c; --danger-soft:rgba(245,154,140,.13);
  --shadow:0 18px 46px rgba(9,6,14,.50),0 2px 8px rgba(9,6,14,.36);`;
const light = `
  color-scheme: light;
  --bg:#f8f6fa; --surface:#ffffff; --raised:#eeeaf2; --sunken:#f0edf4;
  --line:rgba(50,38,66,.12); --line-strong:rgba(50,38,66,.24);
  --text:#292431; --muted:#5f5669; --faint:#786f84;
  --accent:#a23a63; --accent-strong:#84284d; --accent-soft:rgba(162,58,99,.09); --accent-line:rgba(162,58,99,.40); --accent-ink:#ffffff;
  --new:#2c60c0; --tracking:#8b5a08; --cards:#1d7552; --known:#6f667b; --danger:#ab2f1d; --danger-soft:rgba(171,47,29,.08);
  --shadow:0 16px 40px rgba(48,34,66,.20),0 2px 6px rgba(48,34,66,.12);`;

/** Custom properties for `scope`, which carries data-theme="dark|light|auto". */
export const tokens = (scope) => `
${scope}{${dark}
  --ui:system-ui,-apple-system,"Segoe UI",${JA_SANS},sans-serif; --ja:${JA_SANS},sans-serif; --serif:${JA_SERIF};}
${scope}[data-theme="light"]{${light}}
@media (prefers-color-scheme: light){${scope}[data-theme="auto"]{${light}}}
`;
