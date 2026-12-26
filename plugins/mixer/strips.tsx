import {
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from "react";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { useEveryFrame } from "./every-frame";
import {
  dbNear,
  dbText,
  dbToPosition,
  DRUMS,
  faderAt,
  keyOf,
  positionToDb,
  type Fader,
} from "./levels";
import type { Strip } from "./mixer-file";
import type { Player, PlayerState } from "./player";

const FADER_STEPS = 1000;
const METER_DB = 60;
const DB_PER_KEY: Readonly<Record<string, number>> = {
  ArrowUp: 0.5,
  ArrowRight: 0.5,
  ArrowDown: -0.5,
  ArrowLeft: -0.5,
  PageUp: 3,
  PageDown: -3,
};

const FOCUS_RING =
  "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";
const SWITCH_CLASS = cn(
  "inline-flex size-8 cursor-pointer items-center justify-center rounded-md bg-muted text-xs font-medium text-muted-foreground transition-colors hover:text-foreground @3xl:size-6",
  FOCUS_RING,
);

function FaderTrack({
  name,
  db,
  color,
  meter,
  onChange,
}: {
  name: string;
  db: number;
  color: string;
  meter: Ref<HTMLDivElement>;
  onChange: (db: number) => void;
}) {
  const at = dbToPosition(db);
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const change = DB_PER_KEY[event.key];
    if (change === undefined) return;
    event.preventDefault();
    onChange(dbNear(db + change));
  };
  return (
    <div
      className="relative h-9 min-w-0 @3xl:h-36 @3xl:w-9"
      style={{ "--at": at, "--unity": dbToPosition(0) } as CSSProperties}
    >
      <input
        type="range"
        min={0}
        max={FADER_STEPS}
        step={1}
        value={Math.round(at * FADER_STEPS)}
        aria-label={`${name} level`}
        aria-valuetext={dbText(db)}
        onChange={(event) =>
          onChange(
            positionToDb(event.currentTarget.valueAsNumber / FADER_STEPS),
          )
        }
        onKeyDown={onKeyDown}
        onDoubleClick={() => onChange(0)}
        className="peer absolute inset-0 z-10 m-0 size-full cursor-pointer touch-pan-y appearance-none opacity-0 @3xl:touch-none @3xl:[direction:rtl] @3xl:[writing-mode:vertical-lr] [&::-moz-range-thumb]:h-9 [&::-moz-range-thumb]:w-7 @3xl:[&::-moz-range-thumb]:h-7 @3xl:[&::-moz-range-thumb]:w-9 [&::-webkit-slider-thumb]:h-9 [&::-webkit-slider-thumb]:w-7 [&::-webkit-slider-thumb]:appearance-none @3xl:[&::-webkit-slider-thumb]:h-7 @3xl:[&::-webkit-slider-thumb]:w-9"
      />
      <div
        aria-hidden
        className="absolute inset-x-3.5 top-1/2 h-1.5 -translate-y-1/2 overflow-hidden rounded-full bg-muted @3xl:inset-x-auto @3xl:inset-y-3.5 @3xl:left-1/2 @3xl:h-auto @3xl:w-1.5 @3xl:-translate-x-1/2 @3xl:translate-y-0"
      >
        <div
          ref={meter}
          className="size-full origin-left [transform:scaleX(var(--level,0))] @3xl:origin-bottom @3xl:[transform:scaleY(var(--level,0))]"
          style={{ backgroundColor: color }}
        />
      </div>
      <div
        aria-hidden
        className="absolute left-[calc(0.875rem+var(--unity)*(100%-1.75rem))] top-1/2 h-3.5 w-px -translate-1/2 bg-foreground/35 @3xl:bottom-[calc(0.875rem+var(--unity)*(100%-1.75rem))] @3xl:left-1/2 @3xl:top-auto @3xl:h-px @3xl:w-3.5 @3xl:-translate-x-1/2 @3xl:translate-y-1/2"
      />
      <div
        aria-hidden
        className="absolute left-[calc(0.875rem+var(--at)*(100%-1.75rem))] top-1/2 flex h-6 w-3 -translate-1/2 items-center justify-center rounded-[3px] bg-foreground shadow-xs ring-background peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-background @3xl:bottom-[calc(0.875rem+var(--at)*(100%-1.75rem))] @3xl:left-1/2 @3xl:top-auto @3xl:h-3 @3xl:w-6 @3xl:-translate-x-1/2 @3xl:translate-y-1/2"
      >
        <span className="h-4 w-px bg-background @3xl:h-px @3xl:w-4" />
      </div>
    </div>
  );
}

function StripRow({
  name,
  label,
  fader,
  color,
  silent,
  meter,
  onChange,
  onTouch,
  className,
  isPiece = false,
}: {
  name: string;
  label: ReactNode;
  fader: Fader;
  color: string;
  silent: boolean;
  meter: Ref<HTMLDivElement>;
  onChange: (change: Partial<Fader>) => void;
  onTouch: (touched: boolean) => void;
  className?: string;
  isPiece?: boolean;
}) {
  const isUnchanged = fader.db === 0;
  return (
    <div
      role="group"
      aria-label={name}
      onPointerEnter={() => onTouch(true)}
      onPointerLeave={() => onTouch(false)}
      onFocus={() => onTouch(true)}
      onBlur={() => onTouch(false)}
      className={cn(
        "grid h-11 grid-cols-[6.5rem_minmax(0,1fr)_auto] items-center gap-x-2 @3xl:flex @3xl:h-auto @3xl:w-(--strip) @3xl:shrink-0 @3xl:flex-col @3xl:gap-1.5 @3xl:py-2",
        className,
      )}
    >
      <div className={cn("min-w-0 @3xl:contents", isPiece && "pl-2")}>
        <div
          className={cn(
            "text-sm leading-tight @3xl:order-4 @3xl:w-full @3xl:px-0.5 @3xl:text-center @3xl:text-(length:--strip-text)",
            silent && "text-subtle-foreground",
          )}
        >
          {label}
        </div>
        <button
          type="button"
          disabled={isUnchanged}
          aria-label={`${name} at ${dbText(fader.db)}, set to 0 dB`}
          title="Set to 0 dB"
          onClick={() => onChange({ db: 0 })}
          className={cn(
            "relative block cursor-pointer whitespace-nowrap rounded-sm text-xs leading-4 tabular-nums text-foreground after:absolute after:-inset-x-2 after:-bottom-1.5 after:top-0 disabled:cursor-default disabled:text-subtle-foreground @3xl:order-1 @3xl:text-(length:--strip-text) @3xl:after:hidden",
            isUnchanged && "hidden @3xl:block",
            FOCUS_RING,
          )}
        >
          {dbText(fader.db)}
        </button>
      </div>
      <div className={cn("min-w-0 @3xl:order-2", silent && "opacity-50")}>
        <FaderTrack
          name={name}
          db={fader.db}
          color={color}
          meter={meter}
          onChange={(db) => onChange({ db })}
        />
      </div>
      <div className="flex gap-1 @3xl:order-3">
        <button
          type="button"
          aria-label={`Mute ${name}`}
          aria-pressed={fader.muted}
          title="Mute"
          onClick={() => onChange({ muted: !fader.muted })}
          className={cn(
            SWITCH_CLASS,
            "aria-pressed:bg-destructive aria-pressed:text-destructive-foreground",
          )}
        >
          M
        </button>
        <button
          type="button"
          aria-label={`Solo ${name}`}
          aria-pressed={fader.soloed}
          title="Solo"
          onClick={() => onChange({ soloed: !fader.soloed })}
          className={cn(
            SWITCH_CLASS,
            "aria-pressed:bg-attention aria-pressed:text-attention-foreground",
          )}
        >
          S
        </button>
      </div>
    </div>
  );
}

export function Strips({
  player,
  state,
  gains,
  onTouch,
}: {
  player: Player;
  state: PlayerState;
  gains: readonly number[];
  onTouch: (key: string | null) => void;
}) {
  const { mix } = player;
  const { strips } = mix.versions[state.version];
  const faders = state.faders[state.version];
  const [opened, setOpened] = useState(false);
  const meters = useRef(new Map<string, HTMLDivElement>());
  const drums = strips.filter((strip) => strip.drums);
  const rest = strips.filter((strip) => !strip.drums);
  const hasDrumGroup = drums.length > 1;
  const showsPieces = opened || state.onlyDrums;

  useEveryFrame(state.playing, () => {
    const step = Math.floor(player.position() * mix.levelsPerSecond);
    const powers = strips.map((strip, place) =>
      state.playing
        ? 10 ** ((strip.decibels[step] ?? -Infinity) / 10) * gains[place] ** 2
        : 0,
    );
    const show = (key: string, power: number) => {
      const level = 1 + (10 * Math.log10(power)) / METER_DB;
      meters.current
        .get(key)
        ?.style.setProperty(
          "--level",
          Math.min(Math.max(level, 0), 1).toFixed(3),
        );
    };
    strips.forEach((strip, place) => show(keyOf(strip), powers[place]));
    show(
      DRUMS,
      powers.reduce(
        (sum, power, place) => (strips[place].drums ? sum + power : sum),
        0,
      ),
    );
  });

  const wiring = (key: string) => ({
    fader: faderAt(faders, key),
    meter: (element: HTMLDivElement | null) => {
      if (element === null) meters.current.delete(key);
      else meters.current.set(key, element);
    },
    onChange: (change: Partial<Fader>) => player.setFader(key, change),
    onTouch: (touched: boolean) => onTouch(touched ? key : null),
  });

  const stripRow = (strip: Strip, isPiece = false) => (
    <StripRow
      key={strip.insert}
      name={strip.name}
      label={
        <span
          title={strip.name}
          className="block truncate @3xl:line-clamp-2 @3xl:whitespace-normal"
        >
          {strip.name}
        </span>
      }
      color={strip.drums ? "var(--drums)" : "var(--rest)"}
      silent={gains[strips.indexOf(strip)] === 0}
      isPiece={isPiece}
      className={cn(isPiece && !showsPieces && "hidden @3xl:flex")}
      {...wiring(keyOf(strip))}
    />
  );

  return (
    <div
      className="flex flex-col [--strip-text:calc(var(--strip)*0.1875)] [--strip:clamp(3.25rem,(100cqw-1rem)/var(--strips),4rem)] @3xl:flex-row @3xl:overflow-x-auto"
      style={
        { "--strips": strips.length + (hasDrumGroup ? 1 : 0) } as CSSProperties
      }
    >
      {hasDrumGroup ? (
        <div className="@3xl:mr-1 @3xl:flex @3xl:rounded-lg @3xl:bg-surface-recessed @3xl:px-1">
          <StripRow
            name="Drums"
            label={
              <>
                <button
                  type="button"
                  aria-expanded={showsPieces}
                  disabled={state.onlyDrums}
                  onClick={() => setOpened(!opened)}
                  className={cn(
                    "relative -ml-1 flex w-full cursor-pointer items-center gap-1 rounded-md px-1 font-medium after:absolute after:-inset-y-2 after:inset-x-0 disabled:cursor-default @3xl:hidden",
                    FOCUS_RING,
                  )}
                >
                  Drums
                  {state.onlyDrums ? null : (
                    <Icon
                      name="ChevronDown"
                      aria-hidden
                      className={cn(
                        "size-3.5 text-muted-foreground transition-transform duration-200 motion-reduce:transition-none",
                        showsPieces && "rotate-180",
                      )}
                    />
                  )}
                </button>
                <span className="hidden font-medium @3xl:block">Drums</span>
              </>
            }
            color="var(--drums)"
            silent={drums.every((strip) => gains[strips.indexOf(strip)] === 0)}
            {...wiring(DRUMS)}
          />
          {drums.map((strip) => stripRow(strip, true))}
        </div>
      ) : (
        drums.map((strip) => stripRow(strip))
      )}
      {state.onlyDrums ? null : rest.map((strip) => stripRow(strip))}
    </div>
  );
}
