import {
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { placeAt, useEveryFrame, usePlace } from "./every-frame";
import { keyOf } from "./levels";
import type { Mix, Strip } from "./mixer-file";
import type { Player, PlayerState } from "./player";

const COLUMNS = 400;
const HEADROOM_DB = 1.5;
const SHOWN_DB = 36;
const MOST_BAR_LABELS = 8;
const TOUCHED_FILL = {
  drums: "color-mix(in oklab, var(--drums), var(--foreground) 40%)",
  rest: "color-mix(in oklab, var(--rest), var(--foreground) 40%)",
};

const columnsByStrip = new WeakMap<Strip, Float64Array>();

function columnsOf(strip: Strip, mix: Mix): Float64Array {
  const kept = columnsByStrip.get(strip);
  if (kept !== undefined) return kept;
  const steps = (mix.seconds * mix.levelsPerSecond) / COLUMNS;
  const columns = Float64Array.from({ length: COLUMNS }, (_, column) => {
    const from = Math.floor(column * steps);
    const to = Math.max(from + 1, Math.floor((column + 1) * steps));
    let power = 0;
    for (let step = from; step < to; step += 1) {
      power += 10 ** ((strip.decibels[step] ?? -Infinity) / 10);
    }
    return power / (to - from);
  });
  columnsByStrip.set(strip, columns);
  return columns;
}

function powersOf(
  mix: Mix,
  strips: readonly Strip[],
  gains: readonly number[],
  includes: (strip: Strip) => boolean,
): number[] {
  const powers = Array.from({ length: COLUMNS }, () => 0);
  strips.forEach((strip, place) => {
    const gain = gains[place] ** 2;
    if (gain === 0 || !includes(strip)) return;
    columnsOf(strip, mix).forEach((power, column) => {
      powers[column] += power * gain;
    });
  });
  return powers;
}

function loudestLevel(mix: Mix): number {
  const loudest = mix.versions.map(({ strips }) => {
    const asMixed = strips.map(() => 1);
    return Math.max(...powersOf(mix, strips, asMixed, () => true));
  });
  return 10 * Math.log10(Math.max(...loudest));
}

function areaBetween(
  bottoms: readonly number[],
  tops: readonly number[],
): string {
  const points = (heights: readonly number[]) =>
    heights.map((height, column) => `${column} ${(100 - height).toFixed(2)}`);
  return `M${[...points(tops), ...points(bottoms).toReversed()].join("L")}Z`;
}

function areasOf(
  mix: Mix,
  strips: readonly Strip[],
  gains: readonly number[],
  loudest: number,
  touched: string | null,
) {
  const drums = powersOf(mix, strips, gains, (strip) => strip.drums);
  const rest = powersOf(mix, strips, gains, (strip) => !strip.drums);
  const total = drums.map((power, column) => power + rest[column]);
  const quietest = loudest + HEADROOM_DB - SHOWN_DB;
  const heights = total.map((power) =>
    Math.max(0, (100 * (10 * Math.log10(power) - quietest)) / SHOWN_DB),
  );
  const shareOf = (powers: readonly number[]) =>
    powers.map((power, column) =>
      power === 0 ? 0 : (heights[column] * power) / total[column],
    );
  const drumHeights = shareOf(drums);
  const floor = heights.map(() => 0);
  const touchedStrip = strips.find((strip) => keyOf(strip) === touched);
  const below = touchedStrip?.drums === false ? drumHeights : floor;
  const share = shareOf(
    powersOf(mix, strips, gains, (strip) => strip === touchedStrip),
  );
  return {
    all: areaBetween(floor, heights),
    drums: areaBetween(floor, drumHeights),
    touched:
      touchedStrip === undefined
        ? null
        : {
            area: areaBetween(
              below,
              share.map((height, column) => height + below[column]),
            ),
            fill: touchedStrip.drums ? TOUCHED_FILL.drums : TOUCHED_FILL.rest,
          },
  };
}

function labelledBars(bars: number): number[] {
  let step = 1;
  while (bars / step > MOST_BAR_LABELS) step *= 2;
  return Array.from(
    { length: Math.ceil(bars / step) },
    (_, index) => 1 + index * step,
  );
}

function percent(share: number): string {
  return `${(share * 100).toFixed(3)}%`;
}

export function Picture({
  player,
  state,
  gains,
  touched,
}: {
  player: Player;
  state: PlayerState;
  gains: readonly number[];
  touched: string | null;
}) {
  const { mix } = player;
  const { strips } = mix.versions[state.version];
  const bars = Math.ceil(mix.seconds / mix.secondsPerBar - 0.01);
  const loudest = useMemo(() => loudestLevel(mix), [mix]);
  const areas = useMemo(
    () => areasOf(mix, strips, gains, loudest, touched),
    [mix, strips, gains, loudest, touched],
  );
  const [pointed, setPointed] = useState<{
    at: number;
    dragging: boolean;
  } | null>(null);
  const dragging = pointed?.dragging === true;
  const playhead = useRef<HTMLDivElement>(null);
  const place = usePlace(player, state.playing);

  useEveryFrame(state.playing, () => {
    const at = dragging ? pointed.at : player.position();
    if (playhead.current === null) return;
    playhead.current.style.transform = `translateX(${percent(at / mix.seconds)})`;
  });

  const timeAt = (event: PointerEvent<HTMLElement>) => {
    const { left, width } = event.currentTarget.getBoundingClientRect();
    const share = (event.clientX - left) / width;
    return Math.min(Math.max(share, 0), 1) * mix.seconds;
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const targets: Record<string, () => void> = {
      ArrowRight: () => player.seek(place.bar * mix.secondsPerBar),
      ArrowLeft: () => player.seek((place.bar - 2) * mix.secondsPerBar),
      Home: () => player.seek(0),
      " ": () => player.toggle(),
    };
    const move = targets[event.key];
    if (move === undefined) return;
    event.preventDefault();
    move();
  };

  return (
    <div className="flex flex-col gap-1">
      {mix.points.length > 0 ? (
        <div aria-hidden className="relative h-5">
          {mix.points.map((point, index) => (
            <span
              key={index}
              className="absolute flex size-5 -translate-x-1/2 items-center justify-center rounded-full bg-foreground text-xs font-medium text-background ring-1 ring-background"
              style={{
                left: `clamp(0.625rem, ${percent(point.seconds / mix.seconds)}, calc(100% - 0.625rem))`,
              }}
            >
              {index + 1}
            </span>
          ))}
        </div>
      ) : null}
      <div
        role="slider"
        tabIndex={0}
        aria-label="Place in the song"
        aria-valuemin={1}
        aria-valuemax={bars}
        aria-valuenow={place.bar}
        aria-valuetext={`Bar ${place.bar}, ${place.clock}`}
        onKeyDown={onKeyDown}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          setPointed({ at: timeAt(event), dragging: true });
        }}
        onPointerMove={(event) => {
          if (dragging || event.pointerType === "mouse")
            setPointed({ at: timeAt(event), dragging });
        }}
        onPointerUp={(event) => {
          if (!dragging) return;
          player.seek(timeAt(event));
          setPointed(null);
        }}
        onPointerCancel={() => setPointed(null)}
        onPointerLeave={() => {
          if (!dragging) setPointed(null);
        }}
        className="relative h-28 cursor-pointer touch-pan-y select-none overflow-hidden rounded-md bg-surface-recessed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring @3xl:h-36"
      >
        <svg
          aria-hidden
          viewBox={`0 0 ${COLUMNS - 1} 100`}
          preserveAspectRatio="none"
          className="absolute inset-0 size-full"
        >
          <path d={areas.all} fill="var(--rest)" />
          <path
            d={areas.drums}
            fill="var(--drums)"
            stroke="var(--background)"
            strokeWidth={2}
            vectorEffect="non-scaling-stroke"
          />
          {areas.touched === null ? null : (
            <path d={areas.touched.area} fill={areas.touched.fill} />
          )}
        </svg>
        {state.repeat === null ? null : (
          <>
            <div
              className="absolute inset-y-0 left-0 bg-background/70"
              style={{ width: percent(state.repeat.from / mix.seconds) }}
            />
            <div
              className="absolute inset-y-0 right-0 bg-background/70"
              style={{ width: percent(1 - state.repeat.to / mix.seconds) }}
            />
          </>
        )}
        <div
          ref={playhead}
          className="pointer-events-none absolute inset-0 will-change-transform"
        >
          <div className="absolute inset-y-0 left-0 w-0.5 -translate-x-1/2 bg-foreground" />
        </div>
        {pointed === null ? null : (
          <PointedBar player={player} at={pointed.at} dragging={dragging} />
        )}
      </div>
      <div
        aria-hidden
        className="relative h-4 text-xs tabular-nums text-subtle-foreground"
      >
        {labelledBars(bars).map((bar) => (
          <span
            key={bar}
            className="absolute"
            style={{
              left: percent(((bar - 1) * mix.secondsPerBar) / mix.seconds),
            }}
          >
            {bar}
          </span>
        ))}
      </div>
    </div>
  );
}

function PointedBar({
  player,
  at,
  dragging,
}: {
  player: Player;
  at: number;
  dragging: boolean;
}) {
  const share = percent(at / player.mix.seconds);
  return (
    <div className="pointer-events-none absolute inset-0">
      {dragging ? null : (
        <div
          className="absolute inset-y-0 w-px bg-foreground/50"
          style={{ left: share }}
        />
      )}
      <span
        className="absolute top-1 whitespace-nowrap rounded-sm bg-background/90 px-1 text-xs tabular-nums text-foreground"
        style={{ left: share, transform: `translateX(-${share})` }}
      >
        Bar {placeAt(player, at).bar}
      </span>
    </div>
  );
}
