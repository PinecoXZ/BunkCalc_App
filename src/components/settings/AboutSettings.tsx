import React, { useEffect, useRef, useState } from 'react';
import { ChatRoundDots, Restart, Star } from 'reicon-react';
import SubHeader from './SubHeader';
import ThemedIcon from '../ThemedIcon';
import { APP_VERSION_NAME } from '../../lib/constants';
import { useUpdateStore } from '../../store/useUpdateStore';
import { useSettings } from '../../store/useSettings';

interface AboutSettingsProps {
  onBack: () => void;
  onRate: () => void;
  onShare: () => void;
  onFeedback: () => void;
  onOpenLegal: (legal: { title: string; type: 'privacy' | 'terms' }) => void;
}

export const AboutSettings: React.FC<AboutSettingsProps> = ({
  onBack,
  onRate,
  onShare,
  onFeedback,
  onOpenLegal,
}) => {
  const { checkForUpdates, isChecking, isUpdateAvailable, latestVersion } = useUpdateStore();
  const { settings, setSettings } = useSettings();
  const [checkStatusMessage, setCheckStatusMessage] = useState<string | null>(null);
  const clearStatusTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (clearStatusTimerRef.current !== null) {
        window.clearTimeout(clearStatusTimerRef.current);
      }
    };
  }, []);

  const handleManualCheck = async () => {
    if (clearStatusTimerRef.current !== null) {
      window.clearTimeout(clearStatusTimerRef.current);
      clearStatusTimerRef.current = null;
    }
    setCheckStatusMessage('Checking for updates...');
    const hasUpdate = await checkForUpdates(true);
    if (hasUpdate) {
      setCheckStatusMessage(`New update available (v${useUpdateStore.getState().latestVersion})! Check the top banner.`);
    } else {
      setCheckStatusMessage(`You're using the latest version (v${APP_VERSION_NAME}).`);
    }
    clearStatusTimerRef.current = window.setTimeout(() => {
      setCheckStatusMessage(null);
      clearStatusTimerRef.current = null;
    }, 4000);
  };

  return (
    <div className="animate-in fade-in duration-150 space-y-6">
      <SubHeader title="About & Support" onBack={onBack} />

      <div className="neu-card rounded-3xl overflow-hidden divide-y divide-slate-200/50 dark:divide-slate-800/60">
        <button 
          onClick={onRate}
          className="w-full p-4.5 flex justify-between items-center hover:bg-slate-500/5 transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-2xl neu-inset flex items-center justify-center text-amber-500">
              <Star size={20} weight="Filled" />
            </div>
            <span className="text-sm font-bold text-slate-800 dark:text-slate-200">Star on GitHub</span>
          </div>
          <ThemedIcon name="chevronRight" size={16} className="text-slate-400 dark:text-slate-500" />
        </button>
        
        <button 
          onClick={onShare}
          className="w-full p-4.5 flex justify-between items-center hover:bg-slate-500/5 transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-2xl neu-inset flex items-center justify-center text-blue-500">
              <ThemedIcon name="share" size={18} className="text-blue-500" />
            </div>
            <span className="text-sm font-bold text-slate-800 dark:text-slate-200">Share with Friends</span>
          </div>
          <ThemedIcon name="chevronRight" size={16} className="text-slate-400 dark:text-slate-500" />
        </button>

        <button 
          onClick={onFeedback}
          className="w-full p-4.5 flex justify-between items-center hover:bg-slate-500/5 transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-2xl neu-inset flex items-center justify-center text-emerald-500">
              <ChatRoundDots size={20} weight="Filled" />
            </div>
            <span className="text-sm font-bold text-slate-800 dark:text-slate-200">Send Feedback</span>
          </div>
          <ThemedIcon name="chevronRight" size={16} className="text-slate-400 dark:text-slate-500" />
        </button>

        {/* Check for Updates */}
        <button
          onClick={handleManualCheck}
          disabled={isChecking}
          className="w-full p-4.5 flex justify-between items-center hover:bg-slate-500/5 transition-colors cursor-pointer disabled:opacity-60 text-left"
        >
          <div className="flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-2xl neu-inset flex items-center justify-center text-sky-500">
              <Restart size={20} weight="Outline" className={isChecking ? 'animate-spin' : ''} />
            </div>
            <div>
              <p className="text-sm font-bold text-slate-800 dark:text-slate-200">Check for Updates</p>
              <p className="text-[10px] text-slate-500 dark:text-slate-400">
                {checkStatusMessage 
                  ? checkStatusMessage 
                  : isUpdateAvailable 
                    ? `Update v${latestVersion} ready to install`
                    : 'Check GitHub & cloud for latest release'}
              </p>
            </div>
          </div>
          <span className="neu-inset px-2.5 py-1 rounded-xl text-sky-600 dark:text-sky-400 font-bold uppercase text-[10px]">
            {isChecking ? 'Checking...' : isUpdateAvailable ? 'Update' : 'Check'}
          </span>
        </button>

        {/* Auto Update Checks Toggle */}
        <div className="p-4.5 flex justify-between items-center">
          <div>
            <p className="text-sm font-bold text-slate-800 dark:text-slate-200">Automatic Update Checks</p>
            <p className="text-[10px] text-slate-500 dark:text-slate-400">
              Disable for 100% zero-network launch mode
            </p>
          </div>
          <button
            role="switch"
            aria-checked={settings.autoUpdateCheck !== false}
            onClick={() => setSettings({ ...settings, autoUpdateCheck: settings.autoUpdateCheck === false })}
            className={`w-12 h-6 rounded-full transition-all relative neu-inset cursor-pointer ${settings.autoUpdateCheck !== false ? 'bg-blue-500/20' : ''}`}
            aria-label="Toggle Automatic Update Checks"
          >
            <div className={`absolute top-0.5 w-5 h-5 rounded-full transition-all ${settings.autoUpdateCheck !== false ? 'left-6.5 bg-blue-600 shadow-md shadow-blue-500/50' : 'left-0.5 bg-slate-400 dark:bg-slate-600'}`}></div>
          </button>
        </div>

        <button
          type="button"
          onClick={async () => {
            const url = 'https://github.com/PinecoXZ/BunkCalc_App';
            try {
              const { Browser } = await import('@capacitor/browser');
              await Browser.open({ url });
            } catch {
              window.open(url, '_blank', 'noopener,noreferrer');
            }
          }}
          className="w-full p-4.5 flex justify-between items-center hover:bg-slate-500/5 transition-colors cursor-pointer text-left"
        >
          <div className="flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-2xl neu-inset flex items-center justify-center text-purple-500">
              <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="currentColor" viewBox="0 0 24 24">
                <path fillRule="evenodd" clipRule="evenodd" d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z" />
              </svg>
            </div>
            <div>
              <p className="text-sm font-bold text-slate-800 dark:text-slate-200">GitHub Repository</p>
              <p className="text-[10px] text-slate-500 dark:text-slate-400">PinecoXZ / BunkCalc_App</p>
            </div>
          </div>
          <ThemedIcon name="chevronRight" size={16} className="text-slate-400 dark:text-slate-500" />
        </button>

        <button 
          onClick={() => onOpenLegal({ title: 'Privacy Policy', type: 'privacy' })}
          className="w-full p-4.5 text-left hover:bg-slate-500/5 transition-colors font-bold text-slate-700 dark:text-slate-300 flex justify-between items-center text-sm cursor-pointer"
        >
          <span>Privacy Policy</span>
          <ThemedIcon name="chevronRight" size={16} className="text-slate-400 dark:text-slate-500" />
        </button>
        <button 
          onClick={() => onOpenLegal({ title: 'Terms of Service', type: 'terms' })}
          className="w-full p-4.5 text-left hover:bg-slate-500/5 transition-colors font-bold text-slate-700 dark:text-slate-300 flex justify-between items-center text-sm cursor-pointer"
        >
          <span>Terms of Service</span>
          <ThemedIcon name="chevronRight" size={16} className="text-slate-400 dark:text-slate-500" />
        </button>
        <div className="p-4.5 flex justify-between items-center">
          <span className="font-bold text-slate-600 dark:text-slate-400 text-sm">App Version</span>
          <span className="neu-inset px-2.5 py-1 rounded-xl text-slate-600 dark:text-slate-300 font-mono font-bold tracking-widest uppercase text-xs">v{APP_VERSION_NAME}</span>
        </div>
      </div>
    </div>
  );
};

export default AboutSettings;
