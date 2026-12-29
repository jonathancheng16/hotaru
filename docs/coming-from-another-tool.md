# Coming from another tool

Using Yomitan, asbplayer or another app? Your Anki cards stay as they are. What changes is how you make new ones.

Never made cards from sentences before? Read [What is sentence mining?](what-is-sentence-mining.md) first.

## What Hotaru replaces

For Japanese on a computer, one extension does the look-up, the subtitles and the Anki card.

| What you may do now | In Hotaru |
| --- | --- |
| Look up words in a popup dictionary | Point at the word. |
| Use a separate subtitle tool on videos | YouTube and Netflix subtitles work with the same popup. |
| Make a card, then add sound and a picture | Click the meaning. Sentence, sound and picture go on one card. |
| Put a whole dictionary entry on a card | Only the meaning you click goes on. Shift-click to pick more. |
| Mark a word as known | Mark each meaning. [取る has 18.](every-meaning.md) |

## What you can bring

| You have | Where it goes |
| --- | --- |
| Anki cards | They stay in Anki, with their review history. To count their words, go to **Settings > Word list > Anki deck**. |
| A list of words you know (Excel, CSV or text) | **Settings > Word list > File** or **Paste text**. |
| A word spreadsheet from another app, with Word and Status columns | **Settings > Word list > File**. Known and learning words keep their status. |
| Cards with the fields `Target Word` and `Definitions` | **Settings > Anki > Connect cards made by another app**. Their meanings count, and become known as the cards mature. |
| Your own Anki note type | **Settings > Anki**. Choose it and check which field gets what. |
| Yomitan dictionaries (`.zip`) | **Settings > Dictionaries > Add a dictionary**. Jitendex is already built in. |
| Yomitan frequency lists (`.zip`) | **Settings > Dictionaries > Add a frequency list**. Ten Jiten lists are built in. |

A word list says which words you know, but not which meanings. Hotaru labels these words **Assumed known**. Details: [Add the words you know](import-known-words.md).

## Which meanings count from existing Anki cards?

To check existing cards, go to **Settings > Anki > Connect cards made by another app** and press **Connect**. Hotaru looks for the fields `Target Word` and `Definitions`.

- If Jitendex finds just one meaning for the word and reading, Hotaru counts it even if the definition on your card says something different.
- If Jitendex finds several meanings, Hotaru looks for definition lines starting with `∙`. It skips unclear matches, so only part of a card may count.
- If Hotaru matches **every meaning** of a word with several meanings on one card, it skips that card by default. To include these cards, turn on **Count cards that list every definition** and press **Connect** again.

## Before you switch

1. **Turn off** your other look-up and subtitle extensions, so you don't get two popups or two sets of subtitles. Chrome also allows only one recording per tab.
2. **Check AnkiConnect.** Hotaru connects on port 8765 and can't supply an API key. If you use another port or require a key, keep your settings. You can still look up words without sending cards to Anki.
3. [**Install Hotaru**](install.md).

## What Hotaru can't do

If you need one of these, keep your current tool for it.

- **Other languages.** Japanese only.
- **Other browsers and phones.** Google Chrome on a computer only. You can still review your cards on your phone with Anki.
- **Your own videos or subtitle files.** Videos need Japanese subtitles from the site.
- **PDFs and plain text files.**
- **Everything in a Yomitan dictionary.** Only text is kept. Kanji-only dictionaries and pitch accent lists can't be added.
