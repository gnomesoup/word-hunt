# Dictionary source

`dictionary.csv` is the English Scrabble word-game list used for validation in this app. It was sourced from the open-source [`zeisler/scrabble`](https://github.com/zeisler/scrabble) project, specifically [`db/dictionary.csv`](https://github.com/zeisler/scrabble/blob/master/db/dictionary.csv).

The game normalizes entries to lowercase alphabetic words and accepts only entries of three to sixteen letters. A word must be present in this local list to score.
