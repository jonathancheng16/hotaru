# Sentence mining with Hotaru

Hotaru (蛍・ほたる) turns a Japanese word you meet on YouTube, on Netflix or on a web page into a finished Anki card with one click. This guide takes you from nothing installed to a daily routine.

**Where to start**

- **Sentence mining is new to you:** read from the top. You install three things once, and after that mining is a click.
- **You have mined with other tools:** read [If you have mined before](#if-you-have-mined-before), then do the [setup](#set-up).

**Contents**

1. [What sentence mining is](#what-sentence-mining-is)
2. [If you have mined before](#if-you-have-mined-before)
3. [Set up](#set-up)
4. [The cards you need](#the-cards-you-need)
5. [Known, learning and new words](#known-learning-and-new-words)
6. [Mine your first card](#mine-your-first-card)
7. [Review in Anki](#review-in-anki)
8. [When something goes wrong](#when-something-goes-wrong)
9. [Keys](#keys)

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

## If you have mined before

A common setup uses several tools: a pop-up dictionary, a subtitle player, a note type, and field settings in each of them. In Hotaru, one extension does the looking up, the subtitles, the recording and the card.

**The whole workflow**

1. Open Anki and leave it running.
2. Open a video that has Japanese subtitles, or any Japanese page.
3. Point at an underlined word. The video pauses and the popup opens.
4. **Click the definition that fits the sentence.** That click makes the card.
5. Move the pointer away. The video goes on.
6. Review in Anki later.

**What may differ from what you are used to**

| Topic | In Hotaru |
| --- | --- |
| Making the card | There is no separate "add" button. Clicking a definition is the add button. |
| Definition on the card | Only the one you clicked, not the whole entry. Shift-click to choose several, then press Enter. |
| Sound and picture | Cut from the line you just heard, without replaying it. Hotaru replays a line only if you jumped into the middle of it. |
| Progress | Counted for each definition. A word with five meanings stays unfinished until each one is on a card, known or dismissed. |
| Second card for a word | Allowed for a different meaning. Hotaru asks first if you already have a card for the same meaning. |
| Your own note type | Works. Choose it in Settings > Anki and check the field table. See [Use your own note type](#use-your-own-note-type). |
| Words you already know | Read them from an existing Anki deck, a spreadsheet or a text list. See [step 4](#4-tell-hotaru-what-you-know). |
| Your own dictionaries | Settings > Dictionaries > Add a dictionary takes Yomitan `.zip` files for Japanese. |

Turn off other extensions that record the tab or draw their own subtitles. Chrome allows only one recording per tab.

## Set up

You need a computer with Chrome 128 or later. Mining happens on the computer. You can review on your phone.

### 1. Install Anki

Download it from [apps.ankiweb.net](https://apps.ankiweb.net) and open it once.

### 2. Install AnkiConnect

1. In Anki, choose **Tools > Add-ons > Get Add-ons…**
2. Paste this code and press OK:

   ```
   2055492159
   ```

3. Restart Anki.
4. To check it, open <http://127.0.0.1:8765> in Chrome while Anki is running. You should see a short message naming AnkiConnect.

You don't need to change AnkiConnect's settings. If you changed them for another tool, note that Hotaru expects port 8765 and no API key.

### 3. Install Hotaru and connect it

1. Download Hotaru from [its GitHub page](https://github.com/jonathancheng16/hotaru) and unzip it. Keep the folder somewhere permanent, because Chrome runs the extension from there.
2. Open `chrome://extensions` and turn on **Developer mode**, at the top right.
3. Choose **Load unpacked** and select the folder that contains `manifest.json`.
4. A setup page opens. With Anki running, Anki asks whether to allow the extension. Choose **Yes**.
5. Press **Create the note type**.
6. Reload any tabs that were already open.

To make sure it all works, go to **Settings > Anki** and press **Send a test card**. The card appears in Anki with the tag `hotaru-test`. You can delete it.

### 4. Tell Hotaru what you know

At first every word counts as [new](#known-learning-and-new-words), so everything is underlined. Pick whichever fits. The word test is on the setup page, and all of these are in **Settings > Word list**.

- **You are a beginner:** skip this. Mark words as known when you meet them.
- **You already know a lot of Japanese:** take the word test, up to 60 words. It suggests how many common words to mark as known in one go.
- **You have an Anki deck:** Hotaru reads which words you have studied. It never changes those cards.
- **You have a list:** choose an Excel, CSV or text file, or paste the text.

You see the words from a deck or list before anything is saved, and you can undo it later.

## The cards you need

**You need one kind of card: a sentence card with one word in bold.** This is often called a *targeted sentence card*. Hotaru makes it by default, so you can skip to [Mine your first card](#mine-your-first-card) and come back if you want something else.

| Front | Back |
| --- | --- |
| The sentence, with the new word in bold | The word, its reading and pitch accent |
| | The sound of the line |
| | The definition you clicked |
| | The picture |
| | A link to where you found it |

On both sides, point at a word to see its reading. On a touch screen, tap it.

### What is stored on each card

These are the fields of the Hotaru note type. Hotaru fills them in for you.

| Field | What it holds | When it is filled |
| --- | --- | --- |
| Sentence | The line, with the word in bold | Always |
| SentenceFurigana | The line with readings | Always |
| Word | The word in dictionary form | Always |
| Reading | Its reading in kana | Always |
| Definition | The definition you clicked | Always |
| Pitch | The reading with its pitch accent drawn | If the dictionary has the accent |
| SentenceAudio | The sound of the line | Videos |
| WordAudio | A recording of the word alone | When there is no sound of the line, if a recording exists |
| Picture | The scene | Videos |
| Source | The title, a link, and the time in a video | Always |
| Translation, Notes | Nothing until you write something | When you edit the card |
| DefinitionID | A code for the definition | Always. Leave it as it is |

Recordings of single words come from an online dictionary. Only the word and its reading are sent there, and only when you make a card without line sound or press the play button.

### Other kinds of cards

| Card | Front | Good for | Drawback |
| --- | --- | --- | --- |
| **Targeted sentence** (default) | Sentence, one word in bold | Almost everything | You can come to lean on the sentence |
| **Word** | The word alone | Concrete nouns, quick reviews | Hard for verbs and abstract words |
| **Audio** | The sound of the line | Listening | Slower, and only for cards from videos |

If you are not sure, stay with the default. To make word or audio cards instead:

1. In Anki, choose **Tools > Manage Note Types > Add**, and pick **Clone: Hotaru**. Give it a name such as "Hotaru word".
2. Select the copy, press **Cards…**, and replace everything under **Front Template**.

   For word cards:

   ```html
   <div class="front sentence" lang="ja">{{Word}}</div>
   ```

   For audio cards, which show the sentence when there is no sound:

   ```html
   {{#SentenceAudio}}{{SentenceAudio}}{{/SentenceAudio}}
   {{^SentenceAudio}}<div class="front sentence" lang="ja">{{Sentence}}</div>{{/SentenceAudio}}
   ```

3. In Hotaru, go to **Settings > Anki** and choose the copy under **Note type**. The fields are matched for you.

Work on a copy, not on the Hotaru note type itself. Once you change the original, Hotaru leaves its design alone, so it no longer gets design updates.

### Use your own note type

Go to **Settings > Anki**, choose your note type, and look at the table that appears. It shows each field in Anki and what goes into it. Hotaru suggests matches by name, so check these:

| Hotaru calls it | Common field names |
| --- | --- |
| Sentence | Sentence, Context |
| Word | Word, Expression, Vocab |
| Reading | Reading, ExpressionReading |
| Definition | Definition, MainDefinition, Meaning, Glossary |
| Sound of the line | SentenceAudio |
| Sound of the word | WordAudio, ExpressionAudio |
| Picture | Picture, Image, Screenshot |

- **A sentence, a word and a definition are the minimum.** The rest is worth having but optional.
- **Some note types have switch fields**, such as `IsSentenceCard`, which need any text in them to work. Fill such a field with one of the choices that begin "An x".
- **Anki's own Basic note type works too.** The sentence goes on the front and everything else on the back.

Press **Send a test card** afterwards and look at it in Anki.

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

## Mine your first card

### From YouTube or Netflix

1. Open Anki.
2. Open a video that has Japanese subtitles. On YouTube, automatic ones work too, though they contain mistakes.
3. **On Netflix, click the Hotaru icon in Chrome's toolbar once in that tab.** Chrome needs that click before it allows sound to be recorded.
4. Watch until you meet a line with one word you don't know.
5. Point at the word in the subtitles. The video pauses and the popup opens.
6. Read the definitions and click the one that fits this sentence.
7. You see "Card added." The video goes on when you move away from the subtitles.

**If you noticed a mistake,** press **Edit** in the message. It stays for a few seconds. Later, point at the word again and press the pencil beside the definition.

**If you don't want to stop at all,** press <kbd>E</kbd>. Hotaru takes the word you are pointing at, or else the first new word in the line, and picks its likeliest definition. The card is marked as a guess until you confirm it, so check it later.

### From a web page

It works the same way: point at a word, then click a definition. The sentence around the word goes on the card. Pages have no sound or picture, so the card gets a recording of the word if there is one.

### Choosing what to mine

Make a card when all of these are true:

- **You understand the rest of the sentence.** If two words are new, find another sentence for one of them.
- **The word is worth knowing.** The popup shows how common it is in several lists, and 1 is the most common. As a rule of thumb, beginners can stick to the first 5,000 or so and let rarer ones go.
- **The sentence makes sense by itself.** Skip a line such as それはちょっと, which means little without the scene.

You don't have to mine every unknown word. Common words come back.

For a word you already know, press **Mark all known** in the popup. For a name, press the crossed-out eye to ignore it.

### If too much is underlined

If a page is covered in blue, go to **Settings > General > Only underline new words ranked** and enter a range, such as 1 to 5,000.

## Review in Anki

### Every day

1. In Anki, open the **Hotaru** deck.
2. Read the sentence and try to recall the reading and meaning of the bold word.
3. Press Space to see the back.
4. Judge only the bold word. If you knew its reading and meaning, press **Good**. If not, press **Again**.

Do your reviews before you mine more. They matter more than new cards.

### How many cards

Start with **5 to 10 new cards a day**. Set this in Anki with the gear beside the deck, under **Options > New cards/day**. [Anki's manual](https://docs.ankiweb.net/deck-options.html) estimates that 20 new cards a day grows to about 200 reviews a day.

Mining more than your limit is fine. The extra cards wait their turn.

In the same options, turn on **FSRS**, Anki's newer scheduler, and keep desired retention at its default of 90%.

### On your phone

Make a free AnkiWeb account and press **Sync** in Anki on your computer. Then sign in to AnkiMobile (iPhone, paid) or AnkiDroid (Android, free). Your cards arrive with their sound and pictures.

### How words become known

While Anki is open, Hotaru looks at your cards every hour. When a card reaches an interval of 21 days, its definition counts as known. You can change the number in **Settings > Anki > Known after**.

### Keep a backup

Your cards are in Anki, but your word list is in Chrome, and removing the extension deletes it. Turn on **Settings > Word list > Automatic backup** to save a copy to your Downloads folder every day.

## When something goes wrong

Click the Hotaru icon in Chrome's toolbar first. It shows whether Anki is connected, whether subtitles were found and whether sound is on.

| What you see | What to do |
| --- | --- |
| **"Anki is not answering"** or **"Anki is not open"** | Open Anki. If it is open, check that AnkiConnect is listed under Tools > Add-ons, then restart Anki. Your cards wait in Hotaru and are sent when Anki answers. |
| **"Anki has not allowed this extension yet"** | Look for Anki's question behind your other windows and choose Yes. If you once told it to ignore Hotaru, open Tools > Add-ons > AnkiConnect > Config, remove Hotaru's line from `ignoreOriginList`, and restart Anki. |
| **On a Mac, cards arrive only when Anki is in front** | macOS slows down programs you can't see. Keep part of the Anki window visible, or bring Anki to the front now and then. Hotaru tries waiting cards again every minute. [More about this](https://forums.ankiweb.net/t/recent-anki-updates-bundle-id-change-disabling-app-nap-macos-anki-connect/65550). |
| **No popup** | Reload the tab. Then click the Hotaru icon and check that look-ups are on for this site. |
| **No Hotaru subtitles** | The video needs Japanese subtitles. Click the subtitles button at the top right of the video to choose a track or see what went wrong. |
| **A card has no sound** | Check that the video is not muted. On Netflix, click the Hotaru icon once in that tab. Turn off other extensions that record the tab. These cards have the tag `hotaru-no-sound`. |
| **A card has no picture** | Netflix protects its video, so the picture can come out blank. Hotaru then leaves it out. These cards have the tag `hotaru-no-picture`. |
| **"You already have a card for this meaning"** | Press **Add another** if you want a second one. |
| **An edit doesn't show up in Anki** | Close that card in Anki's Browse window. Hotaru tries again every minute. |
| **Subtitles come too early or too late** | Click the subtitles button on the video and change **Subtitle timing**. |

## Keys

**While watching**

| Key | What it does |
| --- | --- |
| <kbd>A</kbd> / <kbd>D</kbd> | Previous or next line |
| <kbd>R</kbd> | Hear the line again |
| <kbd>E</kbd> | Card for this line, with a guessed meaning |
| <kbd>V</kbd> | Hotaru's subtitles on or off |

**In the popup**

| Key | What it does |
| --- | --- |
| <kbd>1</kbd> to <kbd>9</kbd>, <kbd>0</kbd> | Make a card with that definition |
| <kbd>Shift</kbd> + number, or Shift-click | Choose several, then <kbd>Enter</kbd> |
| <kbd>↑</kbd> <kbd>↓</kbd> | Move through the definitions |
| <kbd>K</kbd> | I know this definition |
| <kbd>D</kbd> | Dismiss this definition, so it stops counting |
| <kbd>U</kbd> | Undo |
| <kbd>C</kbd> | The guess was right |
| <kbd>P</kbd> | Hear the word |
| <kbd>+</kbd> | Add this definition to the card too, from a dictionary other than the main one |
| <kbd>Esc</kbd> | Close |

You can change the keys for watching in **Settings > Shortcuts**.
