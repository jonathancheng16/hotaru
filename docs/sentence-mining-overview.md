# Sentence mining: an overview

This page explains the two ideas behind Hotaru (蛍・ほたる): learning words from sentences you meet, and sorting every word into **known**, **learning** or **new**. To install Hotaru and make cards, see the [how-to guide](sentence-mining.md).

**In short**

- Mine sentences where you know every word but one.
- **New** words are the ones to look for. **Learning** words are on their way. **Known** words need nothing more.
- Your goal is to move words from new to known.

## What sentence mining is

Sentence mining means collecting words from things you watch and read, together with the sentence you found them in, and reviewing them as flashcards.

You are watching a show and someone says:

> 友だちに**勧められて**、日本の映画を見始めた。

You understand everything except 勧められて. You make a card from that line. The front shows the sentence with 勧められて in bold. The back shows its reading, its meaning, the sound of the line and a picture of the scene. A flashcard program then shows you the card again just as you are about to forget it.

This works well because the sentence shows how the word is used, and because you remember the scene it came from.

### Three words you will see everywhere

| Term | Meaning |
| --- | --- |
| **Anki** | The free flashcard program that stores your cards and decides when you see each one. |
| **AnkiConnect** | A free Anki add-on that lets other programs, such as Hotaru, add cards to Anki. |
| **i+1** | A sentence with exactly one thing you don't know. These make the best cards. |

### What you should know first

You need hiragana, katakana and some basic grammar and vocabulary. If nearly every word in a line is new, there are no i+1 sentences to mine yet. Start with easier material or a ready-made beginner deck, and come back when some lines have only one unknown word.

## Known, learning and new words

Hotaru sorts every word into one of three groups. This is how it decides what to underline and how it works out the percentage it shows for a page or video.

| Group | What it means | Underline |
| --- | --- | --- |
| **New** (unknown) | You have done nothing with this word yet. | Blue |
| **Learning** | You have started on it, but you are not finished. | Amber, or dotted green |
| **Known** | You understand it when you read or hear it, without looking it up. | None |

You can also **ignore** a word, such as a name. It gets no underline and is not counted.

### The two kinds of learning

Many words have several meanings, and Hotaru keeps track of each one. The popup shows which kind of learning a word is in:

- **Tracking** (amber): some meanings are done and others are not. The popup shows a count, such as "2 of 5".
- **All in flashcards** (dotted green): every meaning is done, but at least one is still only on a card and not yet known.

A meaning is done when it is on a card or you marked it known. Dismissed meanings are left out of the count, so use Dismiss for rare ones you don't care about.

For example, 取る has many meanings. Make a card for "to take" and the word moves from New to Tracking. Mark or dismiss the others, and it becomes All in flashcards. Once you know the card well, it becomes Known.

### How a word moves between groups

| What happens | The word becomes |
| --- | --- |
| You make a card for one of several meanings | Learning (Tracking) |
| You make a card for its only meaning | Learning (All in flashcards) |
| Its cards reach 21 days in Anki, and no other meanings are left | Known |
| You press **Mark all known** in the popup | Known |
| You make a card with <kbd>E</kbd>, which guesses the meaning | No change until you confirm the guess |
| You mark it in bulk, with the word test for example | Known. The popup says "Assumed known" |

If you change your mind, point at the word and press the undo arrow beside the meaning. Words marked in bulk can be taken back in **Settings > Word list**.

### What the percentage means

The label in the corner of a page, such as "72% known", counts **known** words only. Learning words are shown separately when you point at the label. A word counts each time it appears. Particles, names and ignored words are left out.

For a video, click the subtitles button at the top right of the player to see the same three numbers.

## Next step

Follow the [how-to guide](sentence-mining.md) to set up Hotaru, tell it which words you already know, and make your first card.
