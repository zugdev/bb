import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Player } from "./player";
import { barAt, clockText } from "./timeline";

export function useEveryFrame(active: boolean, draw: () => void): void {
  const latest = useRef(draw);
  useLayoutEffect(() => {
    latest.current = draw;
    draw();
  });
  useEffect(() => {
    if (!active) return;
    let frame = requestAnimationFrame(function next() {
      latest.current();
      frame = requestAnimationFrame(next);
    });
    return () => cancelAnimationFrame(frame);
  }, [active]);
}

export interface Place {
  bar: number;
  clock: string;
}

export function placeAt(player: Player, at: number): Place {
  return { bar: barAt(at, player.mix.secondsPerBar), clock: clockText(at) };
}

export function usePlace(player: Player, playing: boolean): Place {
  const [place, setPlace] = useState(() => placeAt(player, player.position()));
  useEveryFrame(playing, () => {
    const next = placeAt(player, player.position());
    if (next.bar !== place.bar || next.clock !== place.clock) setPlace(next);
  });
  return place;
}
