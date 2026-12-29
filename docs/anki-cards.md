# Finished cards in Anki

Click a meaning in the popup, and Hotaru makes the whole card. You don't type anything.

<table>
<tr><th width="50%">Front</th><th width="50%">Back</th></tr>
<tr valign="top">
<td><img src="images/card-front.png" alt="The front of a card: a sentence with 蛍 in bold"></td>
<td><img src="images/card-back.png" alt="The back of the card: the word, sentence, sound, meaning, picture and source link"></td>
</tr>
</table>

## Front

The sentence, with your new word in bold.

Forgot how a word is read? Point at it, or tap it on a touch screen.

## Back

- The word, its reading and its pitch accent (if the dictionary has it)
- The sentence
- Sound
- The meaning you clicked, and any you added with **+**
- A picture (videos only)
- A link to where you found it, with the time for videos

## Japanese definitions (monolingual)

Want the meaning explained in Japanese? Hotaru comes with an English dictionary, and you can add a Japanese one of your own.

**1. Add the dictionary.** Go to **Settings > Dictionaries > Add a dictionary** and choose a Yomitan `.zip` file. Don't unzip it.

<img src="images/card-add-dictionary.png" width="600" alt="The Dictionaries settings with the Add a dictionary button">

**2. Make the card.** Point at a word, then pick one of three ways.

<img src="images/card-popup.png" width="380" alt="The popup for 蛍 with an English and a Japanese meaning">

**Japanese only:** click the Japanese meaning.

<img src="images/card-japanese.png" width="520" alt="A card meaning in Japanese only">

**English and Japanese:** click the English meaning, then press **+** beside the Japanese one.

<img src="images/card-both.png" width="520" alt="A card meaning in English and Japanese">

**English only:** click the English meaning. That's all.

<img src="images/card-english.png" width="520" alt="A card meaning in English only">

Your word progress is counted by the English meanings, so a Japanese-only card does not count toward it.

## Videos and web pages

| | YouTube and Netflix | Web pages |
| --- | --- | --- |
| Sound | The line you just heard | A recording of the word, if there is one |
| Picture | The scene | None |

Netflix can block the picture. The card is then made without it.

## Sound and privacy

When there is no sound from a video, Hotaru gets a recording of the word from JapanesePod101. It sends only the word and its reading. The play button in the popup does the same.

To turn this off, go to **Settings > Anki > Word recordings from JapanesePod101**.

## Use your own note type

Go to **Settings > Anki** and choose your note type. Hotaru matches the fields by name. Check the table it shows: you need at least a sentence, a word and a definition. Then press **Send a test card** and look at it in Anki.

If your note type has a switch field, such as `IsSentenceCard`, set it to one of the choices that begin "An x".

## Make word cards or audio cards

Hotaru makes sentence cards. To change the front, work on a copy:

1. In Anki, choose **Tools > Manage Note Types > Add**, pick **Clone: Hotaru** and name the copy.
2. Select it, press **Cards…**, and replace the **Front Template** with one of these.
3. In Hotaru, go to **Settings > Anki** and choose the copy under **Note type**.

**Word card**

```html
<div class="front sentence" lang="ja">{{Word}}</div>
```

**Audio card** (shows the sentence when there is no sound)

```html
{{#SentenceAudio}}{{SentenceAudio}}{{/SentenceAudio}}
{{^SentenceAudio}}<div class="front sentence" lang="ja">{{Sentence}}</div>{{/SentenceAudio}}
```

New here? [Install Hotaru](install.md).
