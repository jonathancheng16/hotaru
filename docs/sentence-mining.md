# Sentence mining with Hotaru

Hotaru (蛍・ほたる) turns a Japanese word you meet on YouTube, on Netflix or on a web page into a finished Anki card with one click. This guide takes you from nothing installed to a daily routine.

**Where to start**

- **Sentence mining is new to you:** read the [overview](sentence-mining-overview.md) first. Then read [The Hotaru system](hotaru-system.md), which explains new, learning and known words, and start at [Set up](#set-up).
- **You have mined with other tools:** read [If you have mined before](#if-you-have-mined-before), then do the [setup](#set-up).

**Contents**

1. [If you have mined before](#if-you-have-mined-before)
2. [Set up](#set-up)
3. [The cards you need](#the-cards-you-need)
4. [Mine your first card](#mine-your-first-card)
5. [Review in Anki](#review-in-anki)
6. [When something goes wrong](#when-something-goes-wrong)
7. [Keys](#keys)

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
| Progress | Counted for each definition, in [the Hotaru system](hotaru-system.md). A word with five meanings stays unfinished until each one is on a card, known or dismissed. |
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

At first every word counts as [new](hotaru-system.md#the-three-groups), so everything is underlined. Pick whichever fits. You find all of these on the setup page and in **Settings > Word list**.

- **You are a beginner:** skip this. Mark words as known when you meet them.
- **You already know a lot of Japanese:** take the word test, up to 60 words. It suggests how many common words to mark as known in one go.
- **You have an Anki deck:** choose **Anki deck**. Words on cards with an interval of 21 days or more come in as known, and other cards you have studied as learning. Cards you never studied are left out, and your deck is never changed.
- **You have a word list from another app, a textbook or a friend:** see below.

#### Bring in a word list

Your list doesn't need to say known or learning. It only needs one word on each row.

1. Choose **File**, then **Choose a file**, and pick an Excel, CSV or text file. For a short list, choose **Paste text** instead.
2. Check that Hotaru found the right columns for the word, its reading and its status. Only the word is needed.
3. Tell Hotaru how well you know the words:
   - **The file has a status column,** with labels such as "mastered" or "young": set each label to Known, Learning or Leave out.
   - **It has none:** Hotaru asks "How well do you know these words?"

     | Your answer | What happens |
     | --- | --- |
     | I know these | The words come in as known |
     | I'm still learning these | The words come in as learning |
     | I'm not sure | Hotaru offers the word test instead |

4. Press **Find these words**, look through the list, and press the button that adds them.

Having a list doesn't mean you know the words on it. If you downloaded it and haven't studied it, choose "I'm not sure" and take the test. Marking a word as known by mistake hides it from you, while a known word left as new costs you one click.

You can take an import back with **Undo**. The exception is a spreadsheet that Hotaru recognizes by itself and offers to **Add these words** right away: that one has no Undo.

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

Blue words are new, amber and dotted green words are ones you are learning, and known words have no underline. [The Hotaru system](hotaru-system.md) explains the groups.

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
