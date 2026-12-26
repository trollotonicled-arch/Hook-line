# Hookline

A listening booth that learns your ear. It plays the best 15 seconds of a song from Apple Music; you keep it or toss it, and before each song it tells you the odds that you'll keep it.

**Play it:** https://trollotonicled-arch.github.io/Hook-line/

On iPhone, tap Share → Add to Home Screen and open it from there for true full screen.

The first version is still at [/classic/](https://trollotonicled-arch.github.io/Hook-line/classic/). Both use the same saved votes, so you can switch either way without losing anything.

## How the brain works

The first brain added up points for genre, decade, artist and seven rough sound measures. It treated every artist as a stranger to every other, so keeping Muse told it nothing about Placebo. The new one (`brain.js`) starts from what other people's listening already shows.

1. **A map of about 46,000 artists** (`taste-map.bin`). Artists that the same people play sit close together. One vote now says something about thousands of artists.
2. **Five ways of comparing songs.** Each new song is compared with every song you've voted on: who it's by, same artist, genre, sound and era. Sound now includes a timbre fingerprint, which describes what the voices and instruments are like.
3. **Twelve experts that compete.** Each is a Gaussian process that weighs those five things differently. After every vote they are scored on the guess they made before seeing it, and the ones that keep getting you right get the most say. If you choose by sound more than by artist, it notices.
4. **Honest odds.** The final number is corrected with its own track record, so "80%" should mean that you keep about 8 in 10.
5. **Scouts.** Every couple of votes it searches the whole map for artists you haven't met but should like, and fetches their songs. The old version could only pick from the charts and from artists you'd already kept.

Name a few artists you love on the first screen, or later under **Your taste**, and it starts from there.

The first brain still runs quietly in the background. **Your taste** shows how often each brain called your own votes right, always from guesses made before the vote.

## How much better is it?

Every guess below was made before the model saw the vote. Both brains got the same votes in the same order.

| Test | Votes | Old brain right | New brain right |
| --- | --- | --- | --- |
| 2,057 Last.fm listeners kept out of the training | 11 to 25 | 64% | 75% |
| | 26 to 50 | 67% | 79% |
| | 51 to 80 | 69% | 82% |
| One real person's 2,017 liked and disliked songs, 40 shuffles | 26 to 50 | 57% | 73% |
| | 51 to 80 | 63% | 82% |

Always guessing "toss" would score about 60% on the first test and 50% on the second.

What to know about these numbers:

- The Last.fm listeners never pressed like or dislike. An artist in their top 50 counts as a like, and a similarly popular artist they never played counts as a dislike. Their histories are from about 2008.
- For the sound measures, both brains were given Spotify's published numbers, because the previews themselves can't be used in a bulk test. The timbre fingerprint hasn't been tested on real votes, so the experts that use it have to earn their say.
- The result that counts is the one on your own votes, in **Your taste**.

## How it looks

Every colour comes from the cover that's playing: one main colour for the buttons, odds and hook, a second for highlights, and a dark version of both for the room. The bars cut into the record are the song's own waveform, and the lit stretch is the hook. In full screen the tonearm follows the song and the rings answer the kick drum. If your device asks for reduced motion, the movement is left out.

## Data and credits

- **Songs, previews, artwork:** Apple's iTunes charts and Search API.
- **Artist map:** learned from the [Last.fm 360K dataset](http://ocelma.net/MusicRecommendationDataset/lastfm-360K.html) (Òscar Celma, distributed with permission of [Last.fm](https://www.last.fm) for non-commercial use) and Mack Ward's [Spotify playlist archive](https://github.com/mackorone/spotify-playlist-archive-2) (MIT). It holds only artist names and positions, and nothing about any listener. Because of the Last.fm terms, don't use `taste-map.bin` commercially.
- **Privacy:** your votes and everything learned from them stay in `localStorage` on your device. The only other servers it talks to are Apple's and Google Fonts.

## Files

- `index.html`: the app
- `brain.js`: the taste model, which runs in a background worker
- `taste-map.bin`: the artist map, about 2.9 MB, downloaded once
- `classic/`: the first version

It needs to be opened from a web address. If the map or the worker can't load, the first brain takes over.

## Keys

← toss · → keep · space pause · F full screen · R replay hook · P full preview · T your taste
