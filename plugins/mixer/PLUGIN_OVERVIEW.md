Hear a song in the conversation and mix it there. An agent that works on your music puts the song in its reply as a mixer: every track has a fader, and you can switch between two mixes while they play.

## What you get

- A picture of the song's loudness, with the drums and everything else in two colours. Tap or drag to move, and repeat eight bars to work on a part.
- A switch between the whole track and only the drums.
- A switch between two versions, such as the song as it is and a new mix. Both play at the same time, so you hear the difference at the same place.
- A fader, a mute and a solo button for each track. The drums share one fader and open into kick, snare, hats, toms and the rest.
- Numbered notes from the agent. Tap one to hear the bar before it and the place itself.
- Your levels, kept per version. **Add my levels to the message** writes them into the composer, and **Back to the mix** resets them.

On a phone the tracks are rows with a sideways fader. On a wide screen they stand next to each other like on a mixing desk.

## How it works

The agent saves a `.mixer` file in the thread's storage directory and names it in a message directive:

```text
::mixer{file="song.mixer"}
```

The file holds every track of the finished mix in short pieces. The mixer loads the piece that plays and the next one, so a song starts within a moment and a long one needs no more memory than a short one. The tracks add up to the finished mix while every fader is at 0 dB.

Music goes on while you scroll through the conversation. Only one mixer plays at a time.

## For agents

The bundled `mixer` skill says how to show a mixer, and `bb mixer levels <file>` prints the levels you chose. The plugin's README documents the file format, so any tool can write one. No account or external service is required.
