# When something goes wrong

First, click the Hotaru icon in Chrome's toolbar. It shows whether Anki is connected, and on videos whether subtitles and sound are ready.

[Installing](#installing) · [Words and popup](#words-and-popup) · [YouTube and Netflix](#youtube-and-netflix) · [Anki](#anki) · [Dictionaries and lists](#dictionaries-and-lists) · [Your word list](#your-word-list-is-gone)

## Installing

| What you see | What to do |
| --- | --- |
| **"Manifest file is missing or unreadable"** | Choose the folder that has `manifest.json` directly inside it. If there is no such folder, you may have used the green **Code > Download ZIP** button. Download `hotaru-…zip` from the **Releases** page instead. |
| **Hotaru disappeared or stopped working** | Chrome runs Hotaru from the folder you chose. If you moved or deleted that folder, put it back and press the round arrow on Hotaru at `chrome://extensions`. |

## Words and popup

| What you see | What to do |
| --- | --- |
| **"Reload this tab"** | The tab was open before Hotaru started. Reload it. |
| **No popup when you point at a word** | Reload the tab. Check that **Look-ups on this site** is on. Then check **Settings > General > Start a look-up by**: you may need to hold Shift or click. |
| **"Look-ups don't work on this page"** | Chrome keeps extensions out of its own pages. PDFs and plain text files don't work either. |
| **No words are underlined** | Check that **Word colors on this site** is on. If you set **Only ranks**, words outside that range stay plain. |
| **Too many words are underlined** | Add the words you know, under **Settings > Word list**. Or underline only some ranks, such as 1 to 5,000, with **Settings > General > Only underline new words ranked**. |

## YouTube and Netflix

| What you see | What to do |
| --- | --- |
| **"This video has no Japanese subtitles"** | Choose a video that has them. |
| **"These Japanese subtitles are pictures on Netflix, so words can't be read"** | Some Netflix titles are like this. Try another title. |
| **"Hotaru's subtitles did not load"** | Reload the page. |
| **Subtitles come too early or too late** | Move the pointer over the video, press the subtitles button and change **Subtitle timing**. |
| **"Click the extension icon once to record sound for your cards"** | Click the Hotaru icon once in that tab. This happens mostly on Netflix. |
| **"Another extension is recording this tab"** | Turn that extension off, then reload the tab. |
| **A card has no sound** | Check that the video isn't muted, and see the two rows above. The card is tagged `hotaru-no-sound` in Anki. |
| **A card has no picture** | Netflix protects its video, so the picture can come out blank. Hotaru then leaves it out and tags the card `hotaru-no-picture`. |

## Anki

| What you see | What to do |
| --- | --- |
| **"Anki is not open" or "Anki is not answering"** | Open Anki. If it is already open, check that AnkiConnect is listed under **Tools > Add-ons**, then restart Anki. Your cards wait in Hotaru. |
| **"Anki has not allowed this extension yet"** | Find Anki's question, maybe behind other windows, and choose **Yes**. If you once chose to ignore Hotaru: in Anki, open **Tools > Add-ons > AnkiConnect > Config**, remove Hotaru's line under `ignoreOriginList`, and restart Anki. |
| **"AnkiConnect asks for an API key"** | Keep your API key enabled. Hotaru can't supply a key, so it can't send cards to this setup. You can still look up words. |
| **Cards are still waiting, or Anki refused one** | Open **Settings > Anki > Waiting cards**. Each card shows why. Fix that, then press **Send now**. |
| **On a Mac, cards arrive only when Anki is in front** | Your Mac slows down apps you can't see. Keep part of the Anki window visible. |
| **"Anki did not save the change"** | Close that card in Anki's Browse window. Hotaru tries again every minute. |
| **"You already have a card for this meaning"** | Press **Add another** if you want a second one. |
| **Cards are "missing in Anki"** | Open the right Anki profile, then press **Check now** under **Settings > Anki**. Press **I deleted them** only if you really did. |

## Dictionaries and lists

| What you see | What to do |
| --- | --- |
| **A dictionary or frequency list won't add** | Choose the `.zip` file itself, just as you downloaded it. Don't unzip it. It must be made for Yomitan, and a dictionary must be Japanese. |

## Your word list is gone

Go to **Settings > Word list**, press **Choose backup** and pick your latest backup. Automatic backups are in the **Hotaru backups** folder in Downloads. Added dictionaries aren't in backups, so add their .zip files again.

> [!WARNING]
> Removing Hotaru from Chrome deletes your word list. Turn on **Automatic backup** now, if you haven't.

[Install](install.md) · [How-to guide](how-to-guide.md) · [← Back to the main page](../README.md)
