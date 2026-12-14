import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  Volume2,
  VolumeX,
  ImagePlus,
  Trash2,
  SlidersHorizontal,
  ChevronDown,
  ChevronUp,
  RotateCcw,
  Eye,
  Sparkles,
  Compass,
  Settings,
} from 'lucide-react';
import { createBuiltinNatureScenes, loadImageFileToScene } from './natureScenes';
import {
  DEFAULT_APP_SETTINGS,
  PortalScene3DController,
  type AppSettings,
  type DestinationOption,
  type InteractionMode,
} from './portalScene3D';
import { InfiniteSparkSlider } from './InfiniteSparkSlider';
import { SettingsModal } from './SettingsModal';
import { INITIAL_MISSIONS, type Mission } from './missions';

const SETTINGS_STORAGE_KEY = 'sling-ring-portal-settings-v1';

function loadInitialSettings(): AppSettings {
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_APP_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return { ...DEFAULT_APP_SETTINGS, ...parsed };
  } catch {
    return { ...DEFAULT_APP_SETTINGS };
  }
}

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const controllerRef = useRef<PortalScene3DController | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [portalCount, setPortalCount] = useState(0);
  const [openSceneIds, setOpenSceneIds] = useState<string[]>([]);
  const [hasOpenedOnce, setHasOpenedOnce] = useState(false);
  const [slingRingEquipped, setSlingRingEquipped] = useState(false);
  const [selectedDestination, setSelectedDestination] = useState(0);
  const [destinations, setDestinations] = useState<DestinationOption[]>([]);
  const [interactionMode, setInteractionMode] = useState<InteractionMode>('cast');
  const [notice, setNotice] = useState<string | null>(null);
  const [controlsOpen, setControlsOpen] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [isSoftwareRendering, setIsSoftwareRendering] = useState(false);
  const [settings, setSettings] = useState<AppSettings>(loadInitialSettings);
  const [resetCounter, setResetCounter] = useState(0);
  const [missions, setMissions] = useState<Mission[]>(INITIAL_MISSIONS);
  const [missionsOpen, setMissionsOpen] = useState(true);

  const noticeTimeoutRef = useRef<number | null>(null);
  const showNotice = useCallback((msg: string, durationMs = 2400) => {
    setNotice(msg);
    if (noticeTimeoutRef.current !== null) {
      window.clearTimeout(noticeTimeoutRef.current);
    }
    noticeTimeoutRef.current = window.setTimeout(() => {
      setNotice(null);
    }, durationMs);
  }, []);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;

    let controller: PortalScene3DController | null = null;
    try {
      const scenes = createBuiltinNatureScenes(720);
      controller = new PortalScene3DController(mount, scenes, {
        onPortalCountChange: (count) => setPortalCount(count),
        onOpenSceneIdsChange: (ids) => setOpenSceneIds(ids),
        onFirstPortalOpened: () => setHasOpenedOnce(true),
        onNotice: (msg, ms) => showNotice(msg, ms),
        onEquippedChange: (equipped) => setSlingRingEquipped(equipped),
        onDestinationChange: (idx) => setSelectedDestination(idx),
        onDestinationsUpdate: (nextList) => setDestinations(nextList),
        onMissionsUpdate: (ms) => setMissions(ms),
      });
      setDestinations(controller.getDestinationOptions());
      setIsSoftwareRendering(controller.isSoftwareRendering());
      controllerRef.current = controller;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'WebGL initialization failed';
      showNotice(`3D renderer error: ${msg}`, 8000);
    }

    return () => {
      controller?.dispose();
      controllerRef.current = null;
      if (noticeTimeoutRef.current !== null) {
        window.clearTimeout(noticeTimeoutRef.current);
      }
    };
  }, [showNotice]);

  useEffect(() => {
    controllerRef.current?.updateSettings(settings);
    try {
      window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // Ignore storage quota errors cleanly
    }
  }, [settings]);

  useEffect(() => {
    controllerRef.current?.setInteractionMode(interactionMode);
  }, [interactionMode]);

  useEffect(() => {
    controllerRef.current?.setInputPaused(settingsOpen);
  }, [settingsOpen]);

  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  const resetSparkSettings = () => {
    updateSettings({
      circleDensity: DEFAULT_APP_SETTINGS.circleDensity,
      flyingSparks: DEFAULT_APP_SETTINGS.flyingSparks,
      sparkGlow: DEFAULT_APP_SETTINGS.sparkGlow,
    });
    setResetCounter((c) => c + 1);
  };

  const resetAllSettings = () => {
    setSettings({ ...DEFAULT_APP_SETTINGS });
    setResetCounter((c) => c + 1);
  };

  const handleFilesSelected = useCallback(async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const controller = controllerRef.current;
    if (!controller) return;
    let added = 0;
    let lastLabel = '';
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      if (!file.type.startsWith('image/')) continue;
      try {
        const scene = await loadImageFileToScene(file);
        controller.prependScene(scene);
        added++;
        lastLabel = scene.label;
      } catch {
        // Ignore invalid image files silently
      }
    }
    if (added > 0) {
      showNotice(added === 1 ? `Added "${lastLabel}"` : `Added ${added} photos`);
    }
  }, [showNotice]);

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    void handleFilesSelected(e.dataTransfer.files);
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
  };

  return (
    <div
      className="relative w-screen h-screen overflow-hidden bg-[#050609] select-none"
      onDrop={handleDrop}
      onDragOver={handleDragOver}
    >
      {/* Isolated WebGL mount container */}
      <div
        ref={mountRef}
        className={`w-full h-full ${interactionMode === 'look' ? 'cursor-grab active:cursor-grabbing' : 'cursor-crosshair'}`}
      />

      {/* Hidden photo picker */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          void handleFilesSelected(e.target.files);
          e.target.value = '';
        }}
      />

      {/* Minimal top-right utility controls */}
      <div className="pointer-events-none fixed top-4 right-4 sm:top-5 sm:right-6 z-20 flex items-center gap-2">
        <button
          type="button"
          onClick={() => setInteractionMode((m) => (m === 'cast' ? 'look' : 'cast'))}
          title={interactionMode === 'cast' ? 'Switch left-drag to First-Person Look' : 'Switch left-drag to Portal Casting'}
          className={`pointer-events-auto inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            interactionMode === 'look'
              ? 'bg-amber-950/90 text-amber-200 border-amber-500/60'
              : 'bg-stone-950/88 text-stone-300 border-stone-700/60 hover:border-amber-500/45 hover:text-amber-100'
          }`}
        >
          {interactionMode === 'look' ? (
            <>
              <Eye className="w-3.5 h-3.5 text-amber-400" />
              <span>Look</span>
            </>
          ) : (
            <>
              <Sparkles className="w-3.5 h-3.5 text-amber-400" />
              <span>Cast</span>
            </>
          )}
        </button>

        <button
          type="button"
          onClick={() => controllerRef.current?.resetCamera()}
          aria-label="Reset 3D camera"
          title="Reset 3D camera"
          className="pointer-events-auto inline-flex items-center justify-center p-2 rounded-lg bg-stone-950/88 text-stone-300 border border-stone-700/60 hover:border-amber-500/45 hover:text-amber-100 transition-colors shrink-0 cursor-pointer"
        >
          <Compass className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="pointer-events-auto inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-stone-950/88 text-stone-300 border border-stone-700/60 hover:border-amber-500/45 hover:text-amber-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <ImagePlus className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Add Photo</span>
        </button>

        {portalCount > 0 && (
          <button
            type="button"
            onClick={() => controllerRef.current?.clearAllPortals()}
            className="pointer-events-auto inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-stone-950/88 text-stone-300 border border-stone-700/60 hover:border-rose-400/50 hover:text-rose-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Clear</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => updateSettings({ muted: !settings.muted })}
          aria-label={settings.muted ? 'Unmute sound' : 'Mute sound'}
          title={settings.muted ? 'Unmute sound' : 'Mute sound'}
          className="pointer-events-auto inline-flex items-center justify-center p-2 rounded-lg bg-stone-950/88 text-stone-300 border border-stone-700/60 hover:text-amber-100 transition-colors shrink-0 cursor-pointer"
        >
          {settings.muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
        </button>

        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          aria-label="Open settings"
          title="Settings"
          className="pointer-events-auto inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-stone-950/88 text-stone-300 border border-stone-700/60 hover:border-amber-500/45 hover:text-amber-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Settings className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Settings</span>
        </button>
      </div>

      {/* Top-Left Mission Tracker HUD */}
      <div className="pointer-events-auto fixed top-4 left-4 sm:top-5 sm:left-6 z-20 flex flex-col gap-2 max-w-[280px] sm:max-w-[320px]">
        <div className="flex items-center justify-between px-3 py-2 bg-stone-950/88 border border-stone-700/65 rounded-lg text-xs backdrop-blur-md">
          <div className="flex items-center gap-2 text-amber-200 font-medium">
            <Sparkles className="w-4 h-4 text-amber-400" />
            <span>Sorcerer Missions</span>
          </div>
          <button
            type="button"
            onClick={() => setMissionsOpen(!missionsOpen)}
            className="text-stone-400 hover:text-stone-200 transition-colors cursor-pointer p-1"
          >
            {missionsOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        </div>

        {missionsOpen && (
          <div className="flex flex-col gap-1.5 p-2.5 bg-stone-950/88 border border-stone-700/65 rounded-lg text-xs backdrop-blur-md max-h-[calc(100vh-140px)] overflow-y-auto">
            {missions.map((m) => {
              const pct = Math.min(100, Math.round((m.currentCount / m.targetCount) * 100));
              return (
                <div key={m.id} className={`p-2 rounded border transition-colors ${m.completed ? 'bg-amber-950/30 border-amber-500/40 text-amber-100' : 'bg-stone-900/60 border-stone-800 text-stone-300'}`}>
                  <div className="flex items-center justify-between mb-1">
                    <span className="font-semibold text-xs tracking-wide">{m.title}</span>
                    <span className="text-[10px] font-mono-tabular text-amber-300">
                      {m.currentCount}/{m.targetCount}
                    </span>
                  </div>
                  <p className="text-[11px] text-stone-400 leading-tight mb-1.5">{m.description}</p>
                  <div className="w-full h-1.5 bg-stone-800 rounded-full overflow-hidden">
                    <div
                      className={`h-full transition-all duration-300 ${m.completed ? 'bg-amber-400' : 'bg-amber-600'}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Transient feedback message */}
      {notice && (
        <div className="pointer-events-none fixed top-16 left-1/2 -translate-x-1/2 z-20 px-4 py-1.5 rounded-lg bg-stone-950/92 border border-amber-500/40 text-xs text-amber-100/95 whitespace-nowrap">
          {notice}
        </div>
      )}



      {/* Bottom-right Sling Ring Equip [F] & Destination [1-4] Selector */}
      <div className="fixed bottom-4 right-4 sm:bottom-5 sm:right-6 z-20 flex flex-col items-end gap-2 max-w-[calc(100vw-2rem)]">
        <button
          type="button"
          onClick={() => controllerRef.current?.toggleSlingRingEquipped()}
          className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
            slingRingEquipped
              ? 'bg-amber-950/90 border-amber-500/65 text-amber-100'
              : 'bg-stone-950/90 border-stone-700/65 text-stone-300 hover:border-amber-500/45 hover:text-amber-100'
          }`}
        >
          <kbd className="px-1.5 py-0.5 rounded bg-stone-900 border border-stone-700 font-mono-tabular text-[10px] text-amber-300">
            F
          </kbd>
          <span>{slingRingEquipped ? 'Sling Ring Equipped' : 'Equip Sling Ring'}</span>
        </button>

        {destinations.length > 0 && (
          <div className="flex flex-wrap justify-end gap-1.5">
            {destinations.map((dest, idx) => {
              const active = idx === selectedDestination;
              const isOpen = openSceneIds.includes(dest.id);
              return (
                <button
                  key={dest.id}
                  type="button"
                  onClick={() => controllerRef.current?.setSelectedDestination(idx)}
                  title={`Press ${idx + 1} to select ${dest.label}${isOpen ? ' (portal open)' : ''}`}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] transition-colors cursor-pointer ${
                    active
                      ? 'bg-amber-950/90 border-amber-500/65 text-amber-100'
                      : 'bg-stone-950/88 border-stone-700/60 text-stone-400 hover:border-stone-500/70 hover:text-stone-200'
                  }`}
                >
                  <kbd
                    className={`px-1 py-0.5 rounded font-mono-tabular text-[10px] ${
                      active
                        ? 'bg-amber-900/70 text-amber-200 border border-amber-500/40'
                        : 'bg-stone-900 text-stone-400 border border-stone-700/70'
                    }`}
                  >
                    {idx + 1}
                  </kbd>
                  <span className="max-w-[96px] truncate hidden md:inline">{dest.label}</span>
                  {isOpen && (
                    <Sparkles className="w-3 h-3 text-amber-400 shrink-0" aria-label="Portal open" />
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Initial subtle onboarding hint before first portal */}
      {!hasOpenedOnce && (
        <div className="pointer-events-none fixed bottom-48 sm:bottom-20 left-1/2 -translate-x-1/2 z-10 text-center px-4">
          <p className="text-xs sm:text-sm text-stone-400/85 tracking-wide">
            {slingRingEquipped
              ? 'Drag a circle to cast · Walk through · Slash across to close · Right-drag to look'
              : 'Press F to equip Sling Ring · Press 1–4 to choose destination'}
          </p>
        </div>
      )}

      {/* Full Settings Menu Modal */}
      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        onUpdate={updateSettings}
        onResetAll={resetAllSettings}
        resetCounter={resetCounter}
        isSoftwareRendering={isSoftwareRendering}
      />
    </div>
  );
}
