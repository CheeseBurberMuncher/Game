import React, { useEffect, useState } from 'react';
import {
  Flame,
  Aperture,
  Compass,
  Sliders,
  X,
  RotateCcw,
} from 'lucide-react';
import {
  DEFAULT_APP_SETTINGS,
  type AppSettings,
  type DuplicatePortalBehavior,
} from './portalScene3D';
import { type CircleTolerance } from './gestureRecognizer';
import { InfiniteSparkSlider } from './InfiniteSparkSlider';

type SettingsTab = 'sparks' | 'portals' | 'controls' | 'graphics';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  settings: AppSettings;
  onUpdate: (patch: Partial<AppSettings>) => void;
  onResetAll: () => void;
  resetCounter: number;
  isSoftwareRendering: boolean;
}

interface RangeRowProps {
  id: string;
  label: string;
  hint?: string;
  value: number;
  min: number;
  max: number;
  step: number;
  displayValue: string;
  disabled?: boolean;
  onChange: (value: number) => void;
}

function RangeRow({
  id,
  label,
  hint,
  value,
  min,
  max,
  step,
  displayValue,
  disabled = false,
  onChange,
}: RangeRowProps) {
  return (
    <div className={disabled ? 'opacity-45 pointer-events-none' : ''}>
      <div className="flex items-center justify-between text-xs mb-1.5 gap-3">
        <div>
          <label htmlFor={id} className="text-stone-200 font-medium">
            {label}
          </label>
          {hint && <p className="text-[11px] text-stone-400 mt-0.5">{hint}</p>}
        </div>
        <span className="font-mono-tabular text-xs text-amber-200/95 shrink-0">
          {displayValue}
        </span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="spark-slider"
      />
    </div>
  );
}

interface ToggleRowProps {
  id: string;
  label: string;
  hint?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}

function ToggleRow({
  id,
  label,
  hint,
  checked,
  disabled = false,
  onChange,
}: ToggleRowProps) {
  return (
    <div
      className={`flex items-center justify-between gap-4 py-1 ${
        disabled ? 'opacity-45 pointer-events-none' : ''
      }`}
    >
      <div>
        <label htmlFor={id} className="text-xs font-medium text-stone-200 cursor-pointer">
          {label}
        </label>
        {hint && <p className="text-[11px] text-stone-400 mt-0.5">{hint}</p>}
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors cursor-pointer ${
          checked
            ? 'bg-amber-600/85 border-amber-400/70'
            : 'bg-stone-900 border-stone-700'
        }`}
      >
        <span
          className={`inline-block h-4 w-4 rounded-full bg-stone-100 transition-transform ${
            checked ? 'translate-x-5.5' : 'translate-x-1'
          }`}
        />
      </button>
    </div>
  );
}

const TABS: { id: SettingsTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'sparks', label: 'Sparks', icon: Flame },
  { id: 'portals', label: 'Portals', icon: Aperture },
  { id: 'controls', label: 'Controls', icon: Compass },
  { id: 'graphics', label: 'Graphics & Audio', icon: Sliders },
];

export function SettingsModal({
  open,
  onClose,
  settings,
  onUpdate,
  onResetAll,
  resetCounter,
  isSoftwareRendering,
}: SettingsModalProps) {
  const [activeTab, setActiveTab] = useState<SettingsTab>('sparks');

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const isModified = (Object.keys(DEFAULT_APP_SETTINGS) as (keyof AppSettings)[]).some(
    (k) => settings[k] !== DEFAULT_APP_SETTINGS[k],
  );

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/72 p-4 sm:p-6"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
    >
      <div
        className="w-full max-w-3xl max-h-[86vh] flex flex-col rounded-xl bg-stone-950 border border-stone-700/80 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-stone-800">
          <div>
            <h2
              id="settings-modal-title"
              className="font-display text-base sm:text-lg font-semibold tracking-wide text-amber-100"
            >
              Settings
            </h2>
            <p className="text-xs text-stone-400 mt-0.5">
              Tune spark physics, portal casting, first-person movement, and rendering
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="inline-flex items-center justify-center p-2 rounded-lg text-stone-400 hover:text-amber-100 hover:bg-stone-900 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body: Left Category Nav + Right Scrollable Settings */}
        <div className="flex flex-col sm:flex-row flex-1 min-h-0">
          <nav
            aria-label="Settings categories"
            className="flex sm:flex-col gap-1 p-3 sm:w-52 border-b sm:border-b-0 sm:border-r border-stone-800 overflow-x-auto sm:overflow-y-auto shrink-0"
          >
            {TABS.map((tab) => {
              const Icon = tab.icon;
              const selected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    selected
                      ? 'bg-amber-950/90 text-amber-100 border border-amber-500/50'
                      : 'text-stone-400 hover:text-stone-200 hover:bg-stone-900/70 border border-transparent'
                  }`}
                >
                  <Icon className={`w-3.5 h-3.5 ${selected ? 'text-amber-400' : 'text-stone-500'}`} />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="flex-1 overflow-y-auto px-5 py-5 space-y-5">
            {activeTab === 'sparks' && (
              <div className="space-y-4">
                <h3 className="text-xs font-semibold text-amber-200/90">
                  3D Spark Physics & Dynamics
                </h3>
                <RangeRow
                  id="settings-gravity"
                  label="Gravity"
                  hint="Controls how quickly airborne sparks arc toward the courtyard floor"
                  value={settings.sparkGravityScale}
                  min={0.25}
                  max={2.0}
                  step={0.05}
                  displayValue={`${Math.round(settings.sparkGravityScale * 100)}%`}
                  onChange={(v) => onUpdate({ sparkGravityScale: v })}
                />
                <RangeRow
                  id="settings-bounce"
                  label="Floor Bounce & Spatter"
                  hint="Adjusts stone floor rebound and secondary ember spatter"
                  value={settings.sparkBounceScale}
                  min={0}
                  max={2.0}
                  step={0.05}
                  displayValue={`${Math.round(settings.sparkBounceScale * 100)}%`}
                  onChange={(v) => onUpdate({ sparkBounceScale: v })}
                />
                <RangeRow
                  id="settings-turbulence"
                  label="Air Turbulence & Updraft"
                  hint="Controls 3D swirling eddies and thermal lift on micro-sparks"
                  value={settings.sparkTurbulenceScale}
                  min={0}
                  max={2.0}
                  step={0.05}
                  displayValue={`${Math.round(settings.sparkTurbulenceScale * 100)}%`}
                  onChange={(v) => onUpdate({ sparkTurbulenceScale: v })}
                />
              </div>
            )}

            {activeTab === 'portals' && (
              <>
                <div className="space-y-4">
                  <h3 className="text-xs font-semibold text-amber-200/90 mb-3">
                    Portal Spark Emission & Glow
                  </h3>
                  <div className="space-y-4">
                    <InfiniteSparkSlider
                      id="settings-circle-density"
                      label="Circle Line Density"
                      value={settings.circleDensity}
                      onChange={(v) => onUpdate({ circleDensity: Math.max(0, v) })}
                      initialMaxPct={300}
                      resetCounter={resetCounter}
                    />
                    <InfiniteSparkSlider
                      id="settings-flying-sparks"
                      label="Flying Sparks"
                      value={settings.flyingSparks}
                      onChange={(v) => onUpdate({ flyingSparks: Math.max(0, v) })}
                      initialMaxPct={300}
                      resetCounter={resetCounter}
                    />
                    <InfiniteSparkSlider
                      id="settings-spark-glow"
                      label="Spark Glow"
                      value={settings.sparkGlow}
                      onChange={(v) => onUpdate({ sparkGlow: Math.max(0, v) })}
                      initialMaxPct={300}
                      resetCounter={resetCounter}
                    />
                  </div>
                </div>

                <div className="pt-4 border-t border-stone-800/80 space-y-4">
                  <h3 className="text-xs font-semibold text-amber-200/90">
                    Portal Geometry & Timing
                  </h3>
                  <RangeRow
                    id="settings-portal-scale"
                    label="Portal Size Scale"
                    hint="Scales the 3D world radius relative to your traced circle"
                    value={settings.portalScale}
                    min={0.6}
                    max={1.6}
                    step={0.05}
                    displayValue={`${Math.round(settings.portalScale * 100)}%`}
                    onChange={(v) => onUpdate({ portalScale: v })}
                  />
                  <RangeRow
                    id="settings-cast-distance"
                    label="Casting Plane Distance"
                    hint="Distance in front of you where portals materialize"
                    value={settings.castDistance}
                    min={1.6}
                    max={4.0}
                    step={0.05}
                    displayValue={`${settings.castDistance.toFixed(2)} m`}
                    onChange={(v) => onUpdate({ castDistance: v })}
                  />
                  <RangeRow
                    id="settings-open-speed"
                    label="Opening Speed"
                    hint="How fast a portal expands and seals"
                    value={settings.portalOpenSpeed}
                    min={0.5}
                    max={2.5}
                    step={0.05}
                    displayValue={`${Math.round(settings.portalOpenSpeed * 100)}%`}
                    onChange={(v) => onUpdate({ portalOpenSpeed: v })}
                  />
                </div>

                <div className="pt-4 border-t border-stone-800/80 space-y-4">
                  <h3 className="text-xs font-semibold text-amber-200/90">
                    Gestures & Rules
                  </h3>

                  <div>
                    <p className="text-xs font-medium text-stone-200 mb-1">
                      Circle Recognition Tolerance
                    </p>
                    <p className="text-[11px] text-stone-400 mb-2">
                      How strictly your drawn gesture must form a closed circle
                    </p>
                    <div className="grid grid-cols-3 gap-1.5 p-1 rounded-lg bg-stone-900 border border-stone-800">
                      {(['strict', 'balanced', 'forgiving'] as CircleTolerance[]).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => onUpdate({ circleTolerance: mode })}
                          className={`px-3 py-1.5 rounded-md text-xs font-medium capitalize transition-colors cursor-pointer ${
                            settings.circleTolerance === mode
                              ? 'bg-amber-950 text-amber-100 border border-amber-500/50'
                              : 'text-stone-400 hover:text-stone-200 border border-transparent'
                          }`}
                        >
                          {mode}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <p className="text-xs font-medium text-stone-200 mb-1">
                      Same-Destination Portal Limit (Max 1)
                    </p>
                    <p className="text-[11px] text-stone-400 mb-2">
                      What happens if you cast toward a destination that already has an open portal
                    </p>
                    <div className="grid grid-cols-2 gap-1.5 p-1 rounded-lg bg-stone-900 border border-stone-800">
                      {(
                        [
                          { id: 'replace', label: 'Close Previous & Open New' },
                          { id: 'block', label: 'Keep Existing & Fizzle' },
                        ] as { id: DuplicatePortalBehavior; label: string }[]
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => onUpdate({ duplicatePortalBehavior: opt.id })}
                          className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                            settings.duplicatePortalBehavior === opt.id
                              ? 'bg-amber-950 text-amber-100 border border-amber-500/50'
                              : 'text-stone-400 hover:text-stone-200 border border-transparent'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <ToggleRow
                    id="settings-walk-through"
                    label="Walk-Through Traversal"
                    hint="Step directly through any open portal into its 3D destination world"
                    checked={settings.walkThroughEnabled}
                    onChange={(v) => onUpdate({ walkThroughEnabled: v })}
                  />
                </div>
              </>
            )}

            {activeTab === 'controls' && (
              <>
                <div className="space-y-4">
                  <h3 className="text-xs font-semibold text-amber-200/90">
                    Camera & Movement
                  </h3>
                  <RangeRow
                    id="settings-fov"
                    label="Field of View"
                    value={settings.fov}
                    min={50}
                    max={90}
                    step={1}
                    displayValue={`${Math.round(settings.fov)}°`}
                    onChange={(v) => onUpdate({ fov: v })}
                  />
                  <RangeRow
                    id="settings-walk-speed"
                    label="Walk Speed"
                    value={settings.walkSpeed}
                    min={1.5}
                    max={6.0}
                    step={0.1}
                    displayValue={`${settings.walkSpeed.toFixed(1)} m/s`}
                    onChange={(v) => onUpdate({ walkSpeed: v })}
                  />
                  <RangeRow
                    id="settings-look-sens"
                    label="Look Sensitivity"
                    value={settings.lookSensitivity}
                    min={0.25}
                    max={2.5}
                    step={0.05}
                    displayValue={`${Math.round(settings.lookSensitivity * 100)}%`}
                    onChange={(v) => onUpdate({ lookSensitivity: v })}
                  />
                  <RangeRow
                    id="settings-head-bob"
                    label="Walking Head Bob"
                    value={settings.headBobScale}
                    min={0}
                    max={2.0}
                    step={0.1}
                    displayValue={`${Math.round(settings.headBobScale * 100)}%`}
                    onChange={(v) => onUpdate({ headBobScale: v })}
                  />
                </div>

                <div className="pt-4 border-t border-stone-800/80 space-y-3">
                  <ToggleRow
                    id="settings-invert-y"
                    label="Invert Look Y-Axis"
                    hint="Reverses vertical camera pitch when dragging to look"
                    checked={settings.invertLookY}
                    onChange={(v) => onUpdate({ invertLookY: v })}
                  />
                  <ToggleRow
                    id="settings-show-hands"
                    label="Show First-Person Hands"
                    hint="Displays articulated foreground hands and the brass Sling Ring"
                    checked={settings.showHands}
                    onChange={(v) => onUpdate({ showHands: v })}
                  />
                </div>

                <div className="pt-4 border-t border-stone-800/80">
                  <h3 className="text-xs font-semibold text-amber-200/90 mb-3">
                    Controls Reference
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2 text-xs">
                    {[
                      ['F', 'Equip / unequip Sling Ring'],
                      ['1 – 4', 'Select portal destination'],
                      ['WASD / Arrows', 'Walk around courtyard & through portals'],
                      ['Drag Circle', 'Cast portal (opens live as you trace)'],
                      ['Single Slash', 'Manually close an open portal'],
                      ['Right-Drag / Alt', 'Look around first-person view'],
                    ].map(([key, desc]) => (
                      <div key={key} className="flex items-center justify-between gap-2 py-1 border-b border-stone-900">
                        <span className="text-stone-400">{desc}</span>
                        <kbd className="px-1.5 py-0.5 rounded bg-stone-900 border border-stone-700 font-mono-tabular text-[11px] text-amber-200 shrink-0">
                          {key}
                        </kbd>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}

            {activeTab === 'graphics' && (
              <>
                <div className="space-y-4">
                  <h3 className="text-xs font-semibold text-amber-200/90">
                    Audio
                  </h3>
                  <ToggleRow
                    id="settings-sound-enabled"
                    label="Sound Effects"
                    hint="Procedural flint spark crackle, sling ring chime, and portal resonance"
                    checked={!settings.muted}
                    onChange={(enabled) => onUpdate({ muted: !enabled })}
                  />
                  <RangeRow
                    id="settings-volume"
                    label="Master Volume"
                    value={settings.masterVolume}
                    min={0}
                    max={1.5}
                    step={0.05}
                    displayValue={`${Math.round(settings.masterVolume * 100)}%`}
                    disabled={settings.muted}
                    onChange={(v) => onUpdate({ masterVolume: v })}
                  />
                </div>

                <div className="pt-4 border-t border-stone-800/80 space-y-4">
                  <h3 className="text-xs font-semibold text-amber-200/90">
                    3D Rendering & HUD
                  </h3>
                  <RangeRow
                    id="settings-render-scale"
                    label="Render Resolution Scale"
                    hint="Lower for higher frame rates on integrated GPUs"
                    value={settings.renderScale}
                    min={0.5}
                    max={1.0}
                    step={0.05}
                    displayValue={`${Math.round(settings.renderScale * 100)}%`}
                    onChange={(v) => onUpdate({ renderScale: v })}
                  />
                  <ToggleRow
                    id="settings-bloom"
                    label="HDR Spark Bloom"
                    hint={
                      isSoftwareRendering
                        ? 'Disabled automatically on software WebGL renderers'
                        : 'Post-process optical glow around hot spark filaments'
                    }
                    checked={settings.bloomEnabled}
                    disabled={isSoftwareRendering}
                    onChange={(v) => onUpdate({ bloomEnabled: v })}
                  />
                  <RangeRow
                    id="settings-bloom-strength"
                    label="Bloom Intensity"
                    value={settings.bloomIntensity}
                    min={0}
                    max={2.0}
                    step={0.05}
                    displayValue={`${Math.round(settings.bloomIntensity * 100)}%`}
                    disabled={isSoftwareRendering || !settings.bloomEnabled}
                    onChange={(v) => onUpdate({ bloomIntensity: v })}
                  />
                  <ToggleRow
                    id="settings-shadows"
                    label="Dynamic Shadows"
                    hint={
                      isSoftwareRendering
                        ? 'Disabled automatically on software WebGL renderers'
                        : 'Soft stone monolith and floor contact shadows'
                    }
                    checked={settings.shadowsEnabled}
                    disabled={isSoftwareRendering}
                    onChange={(v) => onUpdate({ shadowsEnabled: v })}
                  />
                  <ToggleRow
                    id="settings-quick-hud"
                    label="Show Quick Spark Sliders HUD"
                    hint="Keeps the compact Spark Controls panel in the bottom-left corner"
                    checked={settings.showQuickSparkHud}
                    onChange={(v) => onUpdate({ showQuickSparkHud: v })}
                  />
                </div>
              </>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-5 py-3.5 border-t border-stone-800 bg-stone-950">
          <button
            type="button"
            disabled={!isModified}
            onClick={onResetAll}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
              isModified
                ? 'border-stone-700 text-stone-300 hover:border-amber-500/50 hover:text-amber-100 cursor-pointer'
                : 'border-stone-800/70 text-stone-600 cursor-not-allowed'
            }`}
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset All</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg text-xs font-medium bg-amber-600/90 hover:bg-amber-500 text-stone-950 transition-colors cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
