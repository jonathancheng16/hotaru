# Install Hotaru

Five steps, on a computer with Google Chrome 128 or newer.

## 1. Set up Anki

[Anki](https://apps.ankiweb.net) is the free flashcard app that keeps your cards. You can skip this step if you only want to look words up.

1. Install Anki and open it.
2. Choose **Tools > Add-ons > Get Add-ons…**, enter `2055492159` and press **OK**. This adds AnkiConnect, which lets Hotaru talk to Anki.
3. Restart Anki and leave it open.

## 2. Download Hotaru

1. Download `hotaru-0.1.0.zip` from the [Releases page](https://github.com/jonathancheng16/hotaru/releases). Don't use the green **Code > Download ZIP** button.
2. Unzip it, and move the folder somewhere it can stay, such as Documents. Chrome runs Hotaru from that folder.

## 3. Add it to Chrome

1. Type `chrome://extensions` in the address bar and press Enter.
2. Turn on **Developer mode**, at the top right.
3. Press **Load unpacked** and choose your Hotaru folder.

> [!TIP]
> Chrome says the manifest file is missing? Choose the folder that has `manifest.json` directly inside it.

## 4. Follow the set-up page

It opens by itself. Before you try a word, here’s what Hotaru can access.

- Hotaru reads text across sites for local lookups. With Hotaru subtitles on, it can request subtitles and media from the video site, buffer about a minute of sound and collect stills before you click a meaning. Clicking the toolbar icon can let Hotaru record the whole tab’s sound. Close the tab to end tab recording.
- A video card can include a short clip and a picture cropped from the visible tab. Hotaru saves cards locally and sends them to Anki with the sentence, meaning, source title and link. If you sync Anki, AnkiWeb can receive these too.
- By default, playing a word or making a card without video sound can send the word and reading to JapanesePod101 for a recording. To opt out before trying a word, turn off **Settings > Anki > Word recordings from JapanesePod101**. [Privacy](privacy.md)

Then follow the steps on the page.

1. **Connect Anki.** If Anki asks whether to allow Hotaru, choose **Yes**.
2. **Add the words you know.** [See how](import-known-words.md).
3. **Turn on automatic backup.**
4. **Try your first word.**

Reload any tabs that were already open.

## 5. Check that it works

With Anki open, go to **Settings > Anki** and press **Send a test card**. It appears in Anki, and you can delete it.

Something wrong? See [When something goes wrong](troubleshooting.md). All set? [Make your first card](how-to-guide.md).

## Update

1. Back up your words first: **Settings > Word list > Full backup**.
2. Download the new zip and unzip it. Copy everything inside it into your old Hotaru folder, replacing the files.
3. On `chrome://extensions`, press the round arrow on Hotaru, then reload your open tabs.

> [!WARNING]
> Never press **Remove** to update. It deletes your word list.

[Privacy](privacy.md) · [← Back to the main page](../README.md)
