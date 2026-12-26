# bb-plugin-mixer

Plugin that plays a song as a mixer inside an assistant message. It fills the assistant **message directive** slot with `::mixer{file="song.mixer"}`.

`file` is the name of a `.mixer` file directly in the thread's storage directory. The page reads it with byte ranges from `GET /api/v1/threads/<threadId>/thread-storage/files/<file>`, so it never downloads the whole song.

## Files

| File                                        | What it does                                                                       |
| ------------------------------------------- | ---------------------------------------------------------------------------------- |
| `app.tsx`                                   | Checks the directive, opens the file and shows loading, errors and the mixer       |
| `mixer.tsx`, `picture.tsx`, `strips.tsx`    | The versions, the transport and the notes, the picture of the song, and the faders |
| `player.ts`                                 | Loads the parts and plays them through Web Audio                                   |
| `open-player.ts`                            | Keeps a player for each file, with the levels that were saved                      |
| `timeline.ts`, `levels.ts`, `mixer-file.ts` | Bars and repeats, faders and what they silence, and the file                       |
| `server.ts`                                 | Keeps the levels in the plugin's storage and serves `bb mixer levels`              |

A player outlives its component, so the music goes on when the message scrolls out of the conversation. All versions play at once, and a switch only changes which one is heard.

## The `.mixer` format

1. Four bytes: the length of the index, as a little endian unsigned integer.
2. The index, as UTF-8 JSON.
3. The sounds, one after another. Offsets in the index count from here.

```json
{
  "title": "Song",
  "tempo": 110,
  "beats_per_bar": 4,
  "part_seconds": 5,
  "margin_seconds": 0.1,
  "levels_per_second": 20,
  "quietest": -72,
  "versions": [
    {
      "name": "New mix",
      "seconds": 264.1,
      "strips": [
        {
          "insert": 20,
          "name": "Kick",
          "drums": true,
          "levels": "AAEC…",
          "parts": [[0, 71234], null]
        }
      ]
    }
  ],
  "points": [{ "bar": 33, "beat": 1, "text": "Louder from here" }]
}
```

- `versions` has one or more mixes, each with its `strips` in the order they are shown. The mixer starts with the last one. A strip's `insert` is its number in the song, and `drums` puts it in the drum group.
- `parts` has one entry for each `part_seconds` of the song: the offset and the length of a sound that the browser can decode (AAC in MP4 works everywhere), or `null` for silence. Each sound starts `margin_seconds` before its part and ends as much after it, so that parts join without a gap.
- The sounds of all strips for the same part of a version have to lie next to each other. The page reads them with one request.
- `levels` is base64 with one byte for each 1 / `levels_per_second` of the song. A byte `b` means `quietest * (1 - b / 255)` dB.
- `points` are the notes under the transport.

The strips of a version should add up to the finished mix. Mixes to compare should be equally loud, because the louder one always seems better.

## Commands

```bash
bb mixer levels <file> [--thread <id>] [--json]
```

Prints the faders that differ from the mix. Without `--thread` it reads the thread it runs in.

## Development

```bash
pnpm exec turbo run typecheck test lint --filter=bb-plugin-mixer
```

`test-mix.ts` writes a small file for the tests, and `test-audio.ts` stands in for the browser's audio.
