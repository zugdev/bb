import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { rankPaths } from "../lib/quick-open.js";

const RESULT_LIMIT = 50;

export function QuickOpen({
  paths,
  isLoading,
  onOpen,
  onClose,
}: {
  paths: readonly string[];
  isLoading: boolean;
  onOpen: (path: string) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const selectedRef = useRef<HTMLButtonElement | null>(null);
  const results = useMemo(
    () => rankPaths(paths, query, RESULT_LIMIT),
    [paths, query],
  );

  useEffect(() => inputRef.current?.focus(), []);
  useEffect(() => setSelected(0), [query]);
  useEffect(() => {
    selectedRef.current?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  const choose = (path: string | undefined) => {
    if (path === undefined) return;
    onClose();
    onOpen(path);
  };

  return (
    <div
      className="absolute inset-x-0 top-0 z-20 flex justify-center px-4 pt-2"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-96 w-full max-w-xl flex-col overflow-hidden rounded-md border border-border bg-surface-raised shadow-lg">
        <input
          ref={inputRef}
          type="text"
          value={query}
          placeholder="Go to file…"
          aria-label="Go to file"
          spellCheck={false}
          onBlur={onClose}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.stopPropagation();
              onClose();
            } else if (event.key === "ArrowDown") {
              setSelected((index) => Math.min(index + 1, results.length - 1));
            } else if (event.key === "ArrowUp") {
              setSelected((index) => Math.max(index - 1, 0));
            } else if (event.key === "Enter") {
              choose(results[selected]);
            } else {
              return;
            }
            event.preventDefault();
          }}
          className="h-9 shrink-0 border-b border-border bg-transparent px-3 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none"
        />
        <div className="min-h-0 overflow-y-auto py-1" role="listbox">
          {results.length === 0 ? (
            <p className="px-3 py-2 text-sm text-muted-foreground">
              {isLoading ? "Loading files…" : "No matching files"}
            </p>
          ) : (
            results.map((path, index) => {
              const slash = path.lastIndexOf("/");
              return (
                <button
                  key={path}
                  ref={index === selected ? selectedRef : undefined}
                  type="button"
                  role="option"
                  aria-selected={index === selected}
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseEnter={() => setSelected(index)}
                  onClick={() => choose(path)}
                  className={cn(
                    "flex h-7 w-full cursor-pointer items-baseline gap-2 px-3 text-left text-sm",
                    index === selected && "bg-state-hover",
                  )}
                >
                  <span className="shrink-0 text-foreground">
                    {path.slice(slash + 1)}
                  </span>
                  <span className="min-w-0 truncate text-xs text-muted-foreground">
                    {path.slice(0, Math.max(slash, 0))}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
