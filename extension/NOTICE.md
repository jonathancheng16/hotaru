# Data that ships with Hotaru

The data below is not covered by the license of Hotaru's code. Each keeps its own license.

| Data | Source | License |
| --- | --- | --- |
| Definitions (`dictionaries/jitendex`) | [Jitendex](https://jitendex.org), © Stephen Kraus, built on [JMdict](https://www.edrdg.org/jmdict/j_jmdict.html) by the Electronic Dictionary Research and Development Group | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/), [EDRDG license](https://www.edrdg.org/edrdg/licence.html) |
| Example sentences in it, and in the word test | [Tatoeba](https://tatoeba.org) | [CC BY 2.0 FR](https://creativecommons.org/licenses/by/2.0/fr/) |
| Pitch accents | UniDic 3.1.0, © The UniDic Consortium | BSD, text in `dictionaries/jitendex/LICENSE-UniDic.txt` |
| Frequency lists (`dictionaries/frequency`), which words count as basic, and the ranks in the word test | © Jiten ([jiten.moe](https://jiten.moe)) | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |

Jitendex is repacked as plain text, with the accents and basic words added. The repacked data stays under CC BY-SA 4.0.

**The Jiten lists have been changed** from the files Jiten publishes: only words found in Jitendex are kept, spellings of one word may share a rank, and the lists are repacked into Hotaru's own compact format. The changed lists stay under CC BY-SA 4.0. © Jiten (jiten.moe).

The only frequency lists that ship are the ten from Jiten. The word test (`src/core/level-words.js`) uses ranks from Jiten's Drama list, with meanings from Jitendex and sentences from Tatoeba, under the licenses above. People can add any other Yomitan frequency list themselves (Settings > Dictionaries > Add a frequency list); those stay on their own computer and are not part of Hotaru.
