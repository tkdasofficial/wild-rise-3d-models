/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState } from 'react';
import { CoconutTreeViewport } from './components/CoconutTreeViewport';
import { PineTreeViewport } from './components/PineTreeViewport';
import { RockViewport } from './components/RockViewport';

type AssetCategoryView = 'rocks' | 'coconut' | 'pine';

export default function App() {
  const [category, setCategory] = useState<AssetCategoryView>('rocks');

  return (
    <>
      {category === 'rocks' ? (
        <RockViewport />
      ) : category === 'coconut' ? (
        <CoconutTreeViewport />
      ) : (
        <PineTreeViewport />
      )}

      {/* Compact asset switcher matching the top variant bar aesthetic */}
      <div
        data-testid="tree-species-bar"
        className="pointer-events-auto fixed top-[56px] left-1/2 z-20 -translate-x-1/2 md:top-4 md:left-4 md:translate-x-0 select-none"
        onPointerDown={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        onWheel={(e) => e.stopPropagation()}
      >
        <div
          role="group"
          aria-label="3D asset preview switcher"
          className="flex flex-nowrap items-center whitespace-nowrap rounded-lg border border-white/15 bg-[#161f25]/[0.88] p-1 shadow-[0_8px_24px_rgba(12,20,26,0.22)]"
        >
          {(
            [
              { id: 'rocks', label: 'Rocks' },
              { id: 'coconut', label: 'Coconut' },
              { id: 'pine', label: 'Pine' },
            ] as const
          ).map((item) => {
            const active = category === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={active}
                onClick={() => setCategory(item.id)}
                className={`shrink-0 whitespace-nowrap rounded-[5px] px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs leading-none tracking-wide transition-colors duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#e2a93b] ${
                  active
                    ? 'bg-[#f2f6f3] text-[#132118] font-semibold shadow-xs'
                    : 'text-[#d8e1e6] font-medium hover:text-white hover:bg-white/10'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </div>
    </>
  );
}
