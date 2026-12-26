import React, { useCallback, useState } from 'react';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { useSettings } from '../store/useSettings';
import ThemedIcon, { type IconName } from './ThemedIcon';

export type TabType = 'dashboard' | 'today' | 'stats' | 'settings';

const TABS: readonly { id: TabType; label: string; icon: IconName }[] = [
  { id: 'dashboard', label: 'Dashboard', icon: 'home' },
  { id: 'today', label: 'Today', icon: 'history' },
  { id: 'stats', label: 'Stats', icon: 'chart' },
  { id: 'settings', label: 'Settings', icon: 'settings' },
];

interface Props {
  activeTab: TabType;
  setActiveTab: (tab: TabType) => void;
}

const BottomNav: React.FC<Props> = ({ activeTab, setActiveTab }) => {
  const { settings } = useSettings();
  const [optimisticTab, setOptimisticTab] = useState<TabType | null>(null);
  const [prevActiveTab, setPrevActiveTab] = useState<TabType>(activeTab);

  if (prevActiveTab !== activeTab) {
    setPrevActiveTab(activeTab);
    setOptimisticTab(null);
  }

  const currentTab = optimisticTab ?? activeTab;
  const activeIndex = Math.max(
    0,
    TABS.findIndex((t) => t.id === currentTab)
  );

  const handleTabClick = useCallback(
    (id: TabType) => {
      if (id === currentTab) return;

      // Move the sliding pill on the immediate frame before React switches the heavy page tree
      setOptimisticTab(id);
      React.startTransition(() => {
        setActiveTab(id);
      });

      // Fire-and-forget haptics non-blockingly
      if (settings.hapticsEnabled) {
        Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
      }
    },
    [currentTab, setActiveTab, settings.hapticsEnabled]
  );

  return (
    <nav
      aria-label="Bottom Navigation"
      className="fixed bottom-0 left-0 right-0 z-40 px-3 pt-4 pb-[max(0.875rem,env(safe-area-inset-bottom,0px))] pointer-events-none bg-gradient-to-t from-[#eef1f7] via-[#eef1f7]/85 to-transparent dark:from-[#0f1218] dark:via-[#0f1218]/85"
      style={{ transform: 'translateZ(0)' }}
    >
      <div
        className="relative max-w-md mx-auto rounded-3xl p-1.5 grid grid-cols-4 pointer-events-auto bg-[#f6f8fc] dark:bg-[#161b24] border border-black/[0.06] dark:border-white/[0.08]"
        style={{
          boxShadow: '0 8px 28px rgba(0, 0, 0, 0.14), 0 1px 0 rgba(255, 255, 255, 0.06) inset',
        }}
      >
        {/* Single GPU-composited sliding active pill (transform only, zero layout reflow) */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-1.5 bottom-1.5 left-1.5 rounded-2xl neu-inset shadow-sm will-change-transform flex items-end justify-center pb-0.5"
          style={{
            width: 'calc((100% - 0.75rem) / 4)',
            transform: `translate3d(${activeIndex * 100}%, 0, 0)`,
            transition: 'transform 280ms cubic-bezier(0.22, 1, 0.36, 1)',
          }}
        >
          <span className="w-4 h-0.5 rounded-full bg-blue-600 dark:bg-blue-400" />
        </div>

        {TABS.map((tab) => {
          const isActive = currentTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              aria-label={tab.label}
              aria-current={isActive ? 'page' : undefined}
              onClick={() => handleTabClick(tab.id)}
              className="relative z-10 flex flex-col items-center justify-center gap-0.5 min-h-[48px] rounded-2xl cursor-pointer active:scale-[0.95] transition-transform duration-100 ease-out select-none focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              <div
                className="flex items-center justify-center will-change-transform"
                style={{
                  transform: isActive ? 'translate3d(0, -1px, 0) scale(1.08)' : 'translate3d(0, 0, 0) scale(1)',
                  transition: 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
                }}
              >
                <ThemedIcon
                  name={tab.icon}
                  size={20}
                  weight={isActive ? 'Filled' : 'Outline'}
                  color={isActive ? undefined : 'currentColor'}
                  className={isActive ? 'text-blue-600 dark:text-blue-400' : 'text-slate-400 dark:text-slate-500'}
                />
              </div>

              <span
                className={`text-[10px] font-extrabold uppercase tracking-wide whitespace-nowrap will-change-transform ${
                  isActive ? 'text-blue-600 dark:text-blue-400' : 'text-slate-500 dark:text-slate-400'
                }`}
                style={{
                  opacity: isActive ? 1 : 0.72,
                  transform: isActive ? 'translate3d(0, -1px, 0)' : 'translate3d(0, 0, 0)',
                  transition: 'opacity 200ms ease-out, transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
                }}
              >
                {tab.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};

export default React.memo(BottomNav);
