import React, { useState, useRef, useEffect, useCallback, useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import ThemedIcon from './ThemedIcon';
import { registerBackHandler } from '../lib/backHandler';

interface HelpTooltipProps {
  title?: string;
  content: string;
  position?: 'top' | 'bottom' | 'left' | 'right';
  align?: 'left' | 'center' | 'right';
  className?: string;
}

const VIEWPORT_MARGIN = 12;
const POPOVER_GAP = 8;
const BOTTOM_NAV_CLEARANCE = 88;
const MAX_POPOVER_WIDTH = 260;

export const HelpTooltip: React.FC<HelpTooltipProps> = ({
  title,
  content,
  position = 'bottom',
  align = 'center',
  className = '',
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{ top: number; left: number; width: number } | null>(null);

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;

    const rect = trigger.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const width = Math.min(MAX_POPOVER_WIDTH, vw - VIEWPORT_MARGIN * 2);
    const estHeight = popoverRef.current?.offsetHeight || 110;

    let left = rect.left + rect.width / 2 - width / 2;
    if (align === 'left') left = rect.left;
    if (align === 'right') left = rect.right - width;
    left = Math.max(VIEWPORT_MARGIN, Math.min(left, vw - width - VIEWPORT_MARGIN));

    const spaceBelow = vh - BOTTOM_NAV_CLEARANCE - (rect.bottom + POPOVER_GAP);
    const spaceAbove = rect.top - POPOVER_GAP - VIEWPORT_MARGIN;

    let placeTop = position === 'top';
    if (position === 'bottom' && spaceBelow < estHeight && spaceAbove > spaceBelow) {
      placeTop = true;
    } else if (position === 'top' && spaceAbove < estHeight && spaceBelow > spaceAbove) {
      placeTop = false;
    }

    let top = placeTop ? rect.top - POPOVER_GAP - estHeight : rect.bottom + POPOVER_GAP;
    top = Math.max(VIEWPORT_MARGIN, Math.min(top, vh - estHeight - VIEWPORT_MARGIN));

    setCoords({ top, left, width });
  }, [align, position]);

  useLayoutEffect(() => {
    if (!isOpen) return;
    updatePosition();
    const raf = requestAnimationFrame(updatePosition);
    return () => cancelAnimationFrame(raf);
  }, [isOpen, updatePosition]);

  useEffect(() => {
    if (!isOpen) return;

    const handleClickOutside = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node;
      if (
        triggerRef.current?.contains(target) ||
        popoverRef.current?.contains(target)
      ) {
        return;
      }
      setIsOpen(false);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsOpen(false);
      }
    };

    const handleCloseOnMove = () => setIsOpen(false);

    const unregisterBack = registerBackHandler(() => {
      setIsOpen(false);
      return true;
    });

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('touchstart', handleClickOutside);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', handleCloseOnMove, true);
    window.addEventListener('resize', handleCloseOnMove);

    return () => {
      unregisterBack();
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('touchstart', handleClickOutside);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', handleCloseOnMove, true);
      window.removeEventListener('resize', handleCloseOnMove);
    };
  }, [isOpen]);

  return (
    <span className={`relative inline-flex items-center align-middle ${className}`}>
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={isOpen}
        aria-label={title ? `Info about ${title}` : 'Help info'}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setIsOpen((prev) => !prev);
        }}
        className="relative neu-btn w-6 h-6 rounded-full flex items-center justify-center text-slate-400 hover:text-blue-500 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 cursor-pointer after:content-[''] after:absolute after:-inset-2"
      >
        <ThemedIcon name="help" size={14} />
      </button>

      {isOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={popoverRef}
            role="tooltip"
            onClick={(e) => e.stopPropagation()}
            style={{
              top: coords ? `${coords.top}px` : '-9999px',
              left: coords ? `${coords.left}px` : '-9999px',
              width: coords ? `${coords.width}px` : `${MAX_POPOVER_WIDTH}px`,
              boxShadow: '0 12px 32px rgba(0, 0, 0, 0.28)',
            }}
            className="fixed z-[90] p-3.5 rounded-2xl bg-white dark:bg-[#1a202c] border border-black/[0.08] dark:border-white/[0.12] text-left normal-case tracking-normal text-xs animate-in fade-in zoom-in-95 duration-150"
          >
            {title && (
              <div className="font-extrabold mb-1 text-blue-600 dark:text-blue-400 uppercase tracking-wide text-[10px]">
                {title}
              </div>
            )}
            <p className="text-slate-600 dark:text-slate-300 leading-relaxed font-medium text-xs normal-case tracking-normal">
              {content}
            </p>
          </div>,
          document.body
        )}
    </span>
  );
};

export default HelpTooltip;
