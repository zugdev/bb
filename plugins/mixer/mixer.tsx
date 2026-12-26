import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { experimental_useActiveComposer as useActiveComposer } from "@get-bb/plugin-sdk/app";
import { ActivityMotion } from "@/components/ui/activity-motion";
import { Icon } from "@/components/ui/icon";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";
import { usePlace } from "./every-frame";
import { changedFaders, gainsOf, levelsText } from "./levels";
import type { Player, PlayerState } from "./player";
import { Picture } from "./picture";
import { Strips } from "./strips";
import { BARS_TO_REPEAT, clockText } from "./timeline";

const FOCUS_RING =
  "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";
const QUIET_BUTTON = cn(
  "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md px-2 text-sm text-muted-foreground transition-colors hover:bg-state-hover hover:text-foreground",
  FOCUS_RING,
);

function Choice({
  label,
  options,
  chosen,
  onChoose,
  className,
}: {
  label: string;
  options: readonly string[];
  chosen: number;
  onChoose: (index: number) => void;
  className?: string;
}) {
  return (
    <ToggleGroup
      type="single"
      aria-label={label}
      value={String(chosen)}
      onValueChange={(value) => {
        if (value !== "") onChoose(Number(value));
      }}
      className={cn(
        "grid auto-cols-fr grid-flow-col gap-1 rounded-lg bg-muted p-1",
        className,
      )}
    >
      {options.map((option, index) => (
        <ToggleGroupItem
          key={index}
          value={String(index)}
          className="h-8 min-w-0 cursor-pointer px-3 text-muted-foreground hover:bg-transparent hover:text-foreground data-[state=on]:bg-background data-[state=on]:text-foreground data-[state=on]:shadow-xs"
        >
          <span className="truncate">{option}</span>
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

function Transport({
  player,
  state,
  hasBoth,
}: {
  player: Player;
  state: PlayerState;
  hasBoth: boolean;
}) {
  const { bar, clock } = usePlace(player, state.playing);
  const glyph = state.playing ? "Pause" : "Play";
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <button
        type="button"
        aria-label={state.playing ? "Pause" : "Play"}
        onClick={() => player.toggle()}
        className="inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full bg-primary text-primary-foreground transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
      >
        <ActivityMotion
          motion="spin"
          active={state.waiting}
          icon={state.waiting ? "Spinner" : glyph}
          iconClassName="size-5"
          aria-hidden
        />
      </button>
      <div className="min-w-28 flex-1 leading-tight tabular-nums @2xl:flex-none">
        <div className="text-sm font-medium">Bar {bar}</div>
        <div className="text-xs text-muted-foreground">
          {clock} of {clockText(player.mix.seconds)}
        </div>
      </div>
      <button
        type="button"
        aria-pressed={state.repeat !== null}
        onClick={() => player.toggleRepeat()}
        className={cn(
          QUIET_BUTTON,
          "aria-pressed:bg-muted aria-pressed:text-foreground",
        )}
      >
        <Icon name="Repeat" aria-hidden className="size-4" />
        Repeat {BARS_TO_REPEAT} bars
      </button>
      {hasBoth ? (
        <Choice
          label="What to hear"
          options={["Whole track", "Only drums"]}
          chosen={state.onlyDrums ? 1 : 0}
          onChoose={(index) => player.setOnlyDrums(index === 1)}
          className="w-full @2xl:w-64"
        />
      ) : null}
      {state.failed ? (
        <p role="alert" className="w-full text-sm text-destructive-text">
          The sound didn't load. Check the connection and press play again.
        </p>
      ) : null}
    </div>
  );
}

function Notes({ player }: { player: Player }) {
  const { points, secondsPerBar } = player.mix;
  return (
    <ol className="flex flex-col">
      {points.map((point, index) => (
        <li key={index}>
          <button
            type="button"
            onClick={() => player.playFrom(point.seconds - secondsPerBar)}
            className={cn(
              "flex w-full cursor-pointer items-baseline gap-2 rounded-md px-1 py-1.5 text-left text-sm transition-colors hover:bg-state-hover",
              FOCUS_RING,
            )}
          >
            <span className="flex size-5 shrink-0 items-center justify-center self-start rounded-full bg-foreground text-xs font-medium text-background">
              {index + 1}
            </span>
            <span className="min-w-15 shrink-0 tabular-nums text-muted-foreground">
              Bar {point.bar}
            </span>
            <span className="min-w-0">{point.text}</span>
          </button>
        </li>
      ))}
    </ol>
  );
}

function ChangedLevels({ player, text }: { player: Player; text: string }) {
  const composer = useActiveComposer();
  return (
    <div className="flex flex-wrap gap-1">
      <button
        type="button"
        onClick={() => player.backToTheMix()}
        className={QUIET_BUTTON}
      >
        Back to the mix
      </button>
      {composer === null ? null : (
        <button
          type="button"
          onClick={() => {
            composer.insert(text, { at: "end", block: true });
            composer.focus();
          }}
          className={QUIET_BUTTON}
        >
          Add my levels to the message
        </button>
      )}
    </div>
  );
}

function Legend({ hidden }: { hidden: boolean }) {
  return (
    <div
      className={cn(
        "flex gap-3 text-xs text-muted-foreground",
        hidden && "invisible",
      )}
    >
      <span className="flex items-center gap-1.5">
        <span className="size-2.5 rounded-[3px] bg-(--drums)" />
        Drums
      </span>
      <span className="flex items-center gap-1.5">
        <span className="size-2.5 rounded-[3px] bg-(--rest)" />
        The rest
      </span>
    </div>
  );
}

export function Mixer({ player }: { player: Player }) {
  const { mix } = player;
  const state = useSyncExternalStore(player.subscribe, player.getState);
  const [touched, setTouched] = useState<string | null>(null);
  const version = mix.versions[state.version];
  const faders = state.faders[state.version];
  const gains = useMemo(
    () => gainsOf(version, faders, state.onlyDrums),
    [version, faders, state.onlyDrums],
  );
  const hasBoth =
    version.strips.some((strip) => strip.drums) &&
    version.strips.some((strip) => !strip.drums);
  const changed = changedFaders(version, faders);

  useEffect(
    () => () => {
      if (!player.getState().playing) player.release();
    },
    [player],
  );

  return (
    <section
      aria-label={`Mixer: ${mix.title}`}
      className="my-2 flex flex-col gap-3 [--drums:#257de0] [--rest:#f47230] dark:[--drums:#338ced] dark:[--rest:#e76624]"
    >
      {mix.versions.length > 1 ? (
        <Choice
          label="Version"
          options={mix.versions.map(({ name }) => name)}
          chosen={state.version}
          onChoose={(index) => player.setVersion(index)}
          className="@2xl:w-96"
        />
      ) : null}
      <div className="flex flex-col gap-1">
        <Picture
          player={player}
          state={state}
          gains={gains}
          touched={touched}
        />
        {hasBoth ? <Legend hidden={state.onlyDrums} /> : null}
      </div>
      <Transport player={player} state={state} hasBoth={hasBoth} />
      {mix.points.length > 0 ? <Notes player={player} /> : null}
      <Strips
        player={player}
        state={state}
        gains={gains}
        onTouch={setTouched}
      />
      {changed.length > 0 ? (
        <ChangedLevels
          player={player}
          text={`My levels in ${version.name}: ${levelsText(changed)}`}
        />
      ) : null}
    </section>
  );
}
