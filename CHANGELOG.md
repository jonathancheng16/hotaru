# Changelog

## 0.1.0

The first public release of Hotaru, a Chrome extension for learning Japanese from web pages and videos.

### Added

- Look up Japanese words by pointing at them on web pages and on YouTube and Netflix subtitles.
- Make an Anki card with one click: the meaning you pick, the sentence, and on videos the sound and a picture.
- Underlines that show which words are new, still being learned or on your flashcards, and a word test or import to mark the words you already know.
- Jitendex, a Japanese-English dictionary, built in.
- Ten word frequency lists from Jiten, built in.
- Add your own Yomitan dictionaries and frequency lists as .zip files. Numbered meanings (①, ❶, (1), 1 and so on) become separate definitions, so a card takes one meaning and not the whole entry. A dictionary's repeated heading line is left out. Entries with several spellings can be found by each one. Very large .zip files (more than 65,535 files inside) can be added.
- Backups: by hand, or automatically once a day into your Downloads folder.
- A release zip that you unzip and load into Chrome, with no extra folders to dig through.

### Privacy

- A card made without sound from a video, or the play button, gets a recording of the word from JapanesePod101. This sends the word and its reading there. To switch this off, use **Settings > Anki > Word recordings from JapanesePod101**. It is on to begin with; when it is off, nothing is sent there.
- Cards from web pages keep only the parts of an address that say which page it is (such as a page number or article id). Searches, tracking and sign-in codes are removed. On YouTube the video and time are kept.
- Words that cannot be seen on a page are not underlined, so a page cannot use hidden text to find out which words you know. A page can still tell which of its visible words are underlined.
- In card field templates, only layout HTML and web links work. Other HTML shows as plain text.

### Known limits

- Japanese only. Made for Google Chrome 128 or newer. It is installed by hand and does not update itself.
- PDFs and plain text files are not supported. Half-width katakana (ｱｲｳ) is not found. Some parts of some pages get no underlines.
- Videos need Japanese subtitles. Netflix subtitles made of pictures cannot be read, and Netflix cards can lack a picture.
- Cards from subtitles on "Other sites" (off to begin with) keep the full page address.
- Only the normal AnkiConnect address works, with no API key.
- Added dictionaries are text only (no pictures or sound). Their words are not counted or colored: progress is counted with Jitendex. Kanji-only dictionaries, pitch accent lists and MDict or StarDict files cannot be added.
- Very large dictionaries need a lot of memory while being added (a 400 MB zip needed about 2.4 GB).
- Backups do not include added dictionaries or frequency lists. Keep the .zip files.
- Automatic backup is off until you switch it on.
