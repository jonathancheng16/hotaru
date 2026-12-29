# How Hotaru sorts words

Hotaru underlines words so you can see at a glance what's new to you.

<p align="center"><img src="images/sorts-underlines.png" width="750" alt="A Japanese sentence: 新聞 has a green dotted underline, 取って an amber one and 散歩 a blue one. The other words are plain."></p>

| Underline | Group | What it means |
| --- | --- | --- |
| Blue | **New** | You haven't started on this word. |
| Amber | **Learning** | You've started on some of its meanings, but not all. |
| Green dots | **Learning:** all in flashcards | No meanings are left to add, but at least one is still being learned. |
| None | **Known** | Nothing left to learn. |

Names and grammar words such as particles aren't sorted. You can also tell Hotaru to ignore any word.

## Each meaning counts

Many words mean several things. Hotaru's dictionary lists 18 meanings for 取る. Knowing "to pass" (塩を取る) won't help you with "to take time off" (休みを取る).

<p align="center"><img src="images/sorts-popup.png" width="276" alt="A popup for 取る that says Learning, 1 of 18. The first meaning is in flashcards."></p>

So Hotaru tracks each meaning on its own. A word is **Known** only when you know every meaning, or have dismissed the ones you don't care about.

## How a word becomes known

1. **Make a card** for a meaning. The word turns amber, or green if no other meaning is left.
2. **Review it in Anki.** Once Anki waits 21 days or more before showing the card again, that meaning is known. You can change the number in Settings.
3. **Finish the rest.** When every meaning is known or dismissed, the underline disappears.

Already know a word? Press **Mark all known** in the popup. Know lots of words? You can [bring them in all at once](import-known-words.md). Words brought in that way show as "Assumed known".

Made a mistake? Press the undo arrow beside the meaning.

## How much you know

A label in the corner of a Japanese page shows the share of its words that are **Known**. Point at it to see learning and new words too.

<p align="center"><img src="images/sorts-percent.png" width="138" alt="A label that says 72% known"></p>

On YouTube and Netflix, open the subtitles menu at the top right of the player instead.
