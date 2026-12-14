import React, { useEffect, useState } from 'react';

interface InfiniteSparkSliderProps {
  id: string;
  label: string;
  value: number;
  onChange: (nextMultiplier: number) => void;
  initialMaxPct: number;
  stepPct?: number;
  resetCounter: number;
}

export function InfiniteSparkSlider({
  id,
  label,
  value,
  onChange,
  initialMaxPct,
  stepPct = 5,
  resetCounter,
}: InfiniteSparkSliderProps) {
  const pct = Math.round(value * 100);
  const [trackMaxPct, setTrackMaxPct] = useState(() =>
    Math.max(initialMaxPct, Math.ceil(pct / 50) * 50),
  );
  const [isEditing, setIsEditing] = useState(false);
  const [draftText, setDraftText] = useState(() => String(pct));

  useEffect(() => {
    setTrackMaxPct(initialMaxPct);
  }, [resetCounter, initialMaxPct]);

  useEffect(() => {
    if (!isEditing) {
      setDraftText(String(pct));
    }
  }, [pct, isEditing]);

  useEffect(() => {
    if (pct > trackMaxPct) {
      setTrackMaxPct(Math.max(initialMaxPct, Math.ceil((pct * 1.25) / 50) * 50));
    }
  }, [pct, trackMaxPct, initialMaxPct]);

  const commitDraft = (raw: string) => {
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || raw.trim() === '') {
      setDraftText(String(pct));
      return;
    }
    const clampedPct = Math.max(0, parsed);
    onChange(clampedPct / 100);
    setDraftText(String(Math.round(clampedPct * 100) / 100));
  };

  const handleTrackRelease = () => {
    if (pct >= trackMaxPct * 0.94) {
      setTrackMaxPct((prev) => Math.max(initialMaxPct, Math.ceil((prev * 1.65) / 50) * 50));
    }
  };

  return (
    <div>
      <div className="flex items-center justify-between text-xs mb-1.5 gap-2">
        <label htmlFor={id} className="text-stone-200 truncate">
          {label}
        </label>
        <div className="flex items-center rounded bg-stone-900/95 border border-stone-700/75 focus-within:border-amber-400/70 px-1.5 py-0.5 shrink-0">
          <input
            aria-label={`${label} percentage`}
            type="number"
            min={0}
            step="any"
            value={isEditing ? draftText : String(pct)}
            onFocus={(e) => {
              setIsEditing(true);
              setDraftText(String(pct));
              e.currentTarget.select();
            }}
            onChange={(e) => {
              const nextRaw = e.target.value;
              setDraftText(nextRaw);
              const parsed = Number(nextRaw);
              if (nextRaw.trim() !== '' && Number.isFinite(parsed) && parsed >= 0) {
                onChange(parsed / 100);
              }
            }}
            onBlur={() => {
              setIsEditing(false);
              commitDraft(draftText);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.currentTarget.blur();
              } else if (e.key === 'Escape') {
                setIsEditing(false);
                setDraftText(String(pct));
                e.currentTarget.blur();
              }
            }}
            className="w-16 bg-transparent text-right font-mono-tabular text-xs text-amber-200/95 outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
          />
          <span className="ml-0.5 text-[11px] font-mono-tabular text-stone-400">%</span>
        </div>
      </div>
      <input
        id={id}
        type="range"
        min={0}
        max={trackMaxPct}
        step={stepPct}
        value={Math.min(trackMaxPct, pct)}
        onChange={(e) => onChange(parseFloat(e.target.value) / 100)}
        onPointerUp={handleTrackRelease}
        onTouchEnd={handleTrackRelease}
        onKeyUp={handleTrackRelease}
        className="spark-slider"
      />
    </div>
  );
}
