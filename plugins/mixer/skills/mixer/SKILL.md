---
name: mixer
description: "Show a song as a mixer inline in BB chat, where the user plays it, switches between two mixes or to only the drums, and moves, mutes or solos each track. Use when you have a .mixer file, such as from the FL Studio connection's song_mixer, or need the levels the user chose in one."
---

# Mixer

Use this when the user should hear a song and try levels themselves instead of reading about a mix.

1. Put the `.mixer` file directly in this thread's storage directory, `$BB_THREAD_STORAGE`. The `song_mixer` tool of the FL Studio connection writes one on the computer with FL Studio and says how to copy it. The plugin's README documents the format for other tools.
2. Write the directive on its own line, outside of code, in the message that ends your turn. bb folds away the messages before it, and the mixer with them:

```text
::mixer{file="song.mixer"}
```

The reader sees the mixer as part of your reply, so do not announce it or explain its buttons. The file streams from the thread's storage while it plays, so its size does not matter and the computer that made it can be off.

## What the user can do

- Play, tap the waveform to move, and repeat eight bars.
- Switch between the versions in the file. Both keep playing, so the switch keeps the place.
- Switch between **Whole track** and **Only drums**.
- Move the fader of each track, mute it or solo it.
- Tap a numbered note to hear the bar before it and the place itself.

## Read the levels they chose

```bash
bb mixer levels song.mixer
bb mixer levels song.mixer --thread thr_abc123 --json
```

This prints only what differs from the mix, such as `New mix: Kick +2.0 dB, guitar muted`. Decibels count from the mix in the file, so add them to the faders in the song. The user can also put the same line in a message with **Add my levels to the message**.
