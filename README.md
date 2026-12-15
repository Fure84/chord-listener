# Chord listener

Listens to a song through the microphone (or an audio file) and names its key and chords, then shows guitar and ukulele chord diagrams with finger numbers and text tabs.

Everything runs in the browser. No audio is uploaded.

## Use

Open `index.html`, or the GitHub Pages site. Microphone access needs HTTPS or `localhost`, which GitHub Pages provides.

- **Listen with microphone**: live key and chord detection.
- **Analyze an audio file**: MP3, WAV, M4A or OGG, up to the first 10 minutes.
- **Fingerings**: switch between guitar and ukulele, and flip through alternate shapes per chord.

## How it works

1. A 16384-sample FFT every 125 ms picks tonal peaks and folds them into 12 pitch classes, after estimating the recording's tuning.
2. Chroma vectors are matched against nine chord types (major, minor, 7, m7, maj7, sus2, sus4, dim, 5) and smoothed with a Viterbi pass so chords do not flicker.
3. The key comes from Krumhansl-Schmuckler profiles combined with how well the detected chords fit each key.
4. Fingerings are searched per chord and ranked by finger count, position and open strings.

## Develop

Source is in `src/`. `index.html` is generated.

```
python3 src/build.py     # rebuild index.html
node src/test.js         # synthetic-audio detection and voicing checks
```

## Hosting on GitHub Pages

Settings, Pages, deploy from branch `main`, folder `/ (root)`.
