import { GRAPHICS_PRESETS, type GraphicsPresetId } from '../pine/graphicsSettings';

interface GraphicsQualityBarProps {
  preset: GraphicsPresetId;
  hdrEnabled: boolean;
  onSelectPreset: (preset: GraphicsPresetId) => void;
  onToggleHdr: () => void;
}

/**
 * Compact, single-row floating Graphics Quality & independent HDR toggle bar.
 * - Uses solid translucent RGBA backing (no CSS backdrop-filter over WebGL canvas).
 * - Strictly non-wrapping across both desktop and narrow mobile viewports (390px+).
 */
export function GraphicsQualityBar({
  preset,
  hdrEnabled,
  onSelectPreset,
  onToggleHdr,
}: GraphicsQualityBarProps) {
  return (
    <div
      data-testid="graphics-settings-bar"
      className="pointer-events-auto fixed bottom-4 left-1/2 z-10 -translate-x-1/2 max-w-[calc(100vw-16px)] select-none"
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
    >
      <div className="flex flex-nowrap items-center whitespace-nowrap rounded-lg border border-white/15 bg-[#161f25]/[0.88] p-1 shadow-[0_8px_24px_rgba(12,20,26,0.24)]">
        {/* Five compact quality presets in a single horizontal row: SD | HD | FHD | QHD | UHD */}
        <div
          role="group"
          aria-label="Graphics quality preset"
          className="flex flex-nowrap items-center"
        >
          {GRAPHICS_PRESETS.map((id, idx) => {
            const active = preset === id;
            const prevActive = idx > 0 && GRAPHICS_PRESETS[idx - 1] === preset;
            const showDivider = idx > 0 && !active && !prevActive;

            return (
              <div key={id} className="flex flex-nowrap items-center shrink-0">
                {idx > 0 && (
                  <span
                    aria-hidden="true"
                    className={`h-3 w-px shrink-0 transition-opacity duration-150 ${
                      showDivider ? 'bg-white/20 opacity-100' : 'opacity-0'
                    }`}
                  />
                )}
                <button
                  type="button"
                  aria-pressed={active}
                  onClick={() => onSelectPreset(id)}
                  className={`shrink-0 whitespace-nowrap rounded-[5px] px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs leading-none tracking-wide transition-colors duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#e2a93b] ${
                    active
                      ? 'bg-[#f2f6f3] text-[#132118] font-semibold shadow-xs'
                      : 'text-[#d8e1e6] font-medium hover:text-white hover:bg-white/10'
                  }`}
                >
                  {id}
                </button>
              </div>
            );
          })}
        </div>

        {/* Hairline separator between quality presets and independent HDR toggle */}
        <span aria-hidden="true" className="mx-1.5 sm:mx-2 h-4 w-px shrink-0 bg-white/22" />

        {/* Compact independent HDR ON/OFF toggle immediately to the right on the same horizontal row */}
        <button
          type="button"
          role="switch"
          aria-checked={hdrEnabled}
          aria-label="HDR"
          onClick={onToggleHdr}
          className={`flex shrink-0 flex-nowrap items-center gap-1.5 whitespace-nowrap rounded-[5px] px-2 sm:px-2.5 py-1.5 text-[11px] sm:text-xs leading-none tracking-wide transition-colors duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#e2a93b] ${
            hdrEnabled
              ? 'bg-[#2a2417] text-[#f8d78b] font-semibold ring-1 ring-inset ring-[#e2a93b]/45'
              : 'text-[#d8e1e6] font-medium hover:text-white hover:bg-white/10'
          }`}
        >
          <span>HDR</span>
          <span
            aria-hidden="true"
            className={`relative inline-flex h-[13px] w-[24px] shrink-0 items-center rounded-full transition-colors duration-150 ${
              hdrEnabled ? 'bg-[#d99d2b]' : 'bg-white/22'
            }`}
          >
            <span
              className={`inline-block h-[9px] w-[9px] rounded-full bg-white shadow-xs transition-transform duration-150 ${
                hdrEnabled ? 'translate-x-[13px]' : 'translate-x-[2px]'
              }`}
            />
          </span>
          <span
            className={`w-[22px] text-left text-[10px] font-semibold tabular-nums ${
              hdrEnabled ? 'text-[#f8d78b]' : 'text-[#9fb0ba]'
            }`}
          >
            {hdrEnabled ? 'ON' : 'OFF'}
          </span>
        </button>
      </div>
    </div>
  );
}
