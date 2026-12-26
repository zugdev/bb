import { fadersOf, levelsOf, type VersionLevels } from "./levels";
import { mixerFileUrl, openMix } from "./mixer-file";
import { dropOldest, Player } from "./player";

const OPEN_TIMEOUT_MS = 30_000;
const SAVE_AFTER_MS = 400;
const MOST_PLAYERS = 8;

export interface LevelStore {
  read(): Promise<readonly VersionLevels[]>;
  save(levels: VersionLevels[]): Promise<unknown>;
}

const players = new Map<string, Promise<Player>>();

function saveWhenChanged(player: Player, store: LevelStore): void {
  let { faders } = player.getState();
  let timer: ReturnType<typeof setTimeout> | undefined;
  player.subscribe(() => {
    const changed = player.getState().faders;
    if (changed === faders) return;
    faders = changed;
    clearTimeout(timer);
    timer = setTimeout(() => {
      const levels = levelsOf(player.mix.versions, changed);
      store.save(levels).catch(() => undefined);
    }, SAVE_AFTER_MS);
  });
}

export function playerFor(
  threadId: string,
  file: string,
  store: LevelStore,
): Promise<Player> {
  const url = mixerFileUrl(threadId, file);
  const kept = players.get(url);
  if (kept !== undefined) return kept;
  const opening = Promise.all([
    openMix(url, AbortSignal.timeout(OPEN_TIMEOUT_MS)),
    store.read().catch(() => []),
  ]).then(([mix, levels]) => {
    const player = new Player(mix, fadersOf(mix.versions, levels));
    saveWhenChanged(player, store);
    return player;
  });
  opening.catch(() => players.delete(url));
  players.set(url, opening);
  dropOldest(players, MOST_PLAYERS);
  return opening;
}
