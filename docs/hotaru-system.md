# The Hotaru system: new, learning and known

Hotaru (蛍・ほたる) sorts every Japanese word into one of three groups: **new**, **learning** or **known**. It decides this by tracking every meaning of a word separately.

**Knowing one meaning of a word does not mean you know the word.**

**This is how Hotaru works, not a rule of sentence mining.** You can mine sentences without sorting words at all, and other tools do it in their own ways. For the general method, see [Sentence mining: an overview](sentence-mining-overview.md).

## Every meaning counts

Many words have more than one meaning, and verbs often have a lot. Hotaru's main dictionary lists 18 for 取る. Here are five of them:

| Sentence | What 取る means here |
| --- | --- |
| 塩を**取って**ください。 | to pass, to hand over |
| 休みを**取る**。 | to get, to take (time off) |
| 帽子を**取る**。 | to remove, to take off |
| メモを**取る**。 | to take down (notes) |
| 新聞を**取る**。 | to subscribe to (a newspaper) |

If you only know the first one, the others will still stop you. A tool that marks the whole word as known after one card would hide that from you.

Hotaru gives each meaning its own status. Each one is new, on a card, known or dismissed:

1. You make a card for one meaning. The word becomes **learning**, not known, and the popup shows how many meanings you have covered, such as "1 of 18".
2. You meet the word again with another meaning. It is still underlined, so you notice it and can make a second card.
3. The word becomes **known** only when no meaning is left: you know each one or have dismissed it.

You don't have to learn rare meanings. Dismiss them and they stop counting.

**One exception:** words you mark as known in bulk, or bring in from a list, count as known without a check of each meaning. The popup then says "Assumed known" or "Known, definitions unchecked".

## The three groups

This is how Hotaru decides what to underline and how it works out the percentage it shows for a page or video.

| Group | What it means | Underline |
| --- | --- | --- |
| **New** | You have done nothing with this word yet. | Blue |
| **Learning** | You have started on it, but you are not finished. | Amber, or dotted green |
| **Known** | You understand it when you read or hear it, without looking it up. | None |

You can also **ignore** a word, such as a name. It gets no underline and is not counted.

### The two stages of learning

A learning word is in one of two stages, and the popup shows which:

- **Learning** (amber): you have dealt with some meanings but not all. The popup shows a count, such as "3 of 18".
- **All in flashcards** (dotted green): no meanings are left, but at least one is still only on a card and not yet known.

A meaning is dealt with when it is on a card or you marked it known. Dismissed meanings are left out of the count, so dismiss rare ones you don't care about.

## How a word moves between groups

| What happens | The word becomes |
| --- | --- |
| You make a card for one of several meanings | Learning (amber) |
| You make a card for its only meaning | All in flashcards (dotted green) |
| Its cards reach 21 days in Anki, and no other meanings are left | Known |
| You press **Mark all known** in the popup | Known |
| You make a card with <kbd>E</kbd>, which guesses the meaning | No change until you confirm the guess |
| You mark it as known in bulk, with the word test or a word list | Known. The popup says "Assumed known" |
| You bring it in from a list you are still learning | Learning (amber) |

If you change your mind, point at the word and press the undo arrow beside the meaning. Most words added in bulk can be taken back in **Settings > Word list**.

## What the percentage means

The label in the corner of a page, such as "72% known", counts **known** words only. Learning words are shown separately when you point at the label. A word counts each time it appears. Particles, names and ignored words are left out.

For a video, click the subtitles button at the top right of the player to see the same three numbers.

## Next step

The [how-to guide](sentence-mining.md) shows how to tell Hotaru which words you already know, and how to make your first card.
