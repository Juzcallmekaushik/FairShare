import type { PointerEvent } from 'react';

function canUseCursorFeel(event: PointerEvent<HTMLElement>): boolean {
  if (event.pointerType === 'touch') return false;
  if (
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  ) {
    return false;
  }
  return true;
}

function resetCursorFeel(el: HTMLElement) {
  el.style.setProperty('--fs-tx', '0px');
  el.style.setProperty('--fs-ty', '0px');
  el.style.setProperty('--fs-glow', '0');
  delete el.dataset.feelActive;
}

/**
 * Returns pointer event handlers that drive magnetic pull and cursor-tracking
 * specular spotlight CSS variables (`--fs-tx`, `--fs-ty`, `--fs-mx`, `--fs-my`, `--fs-glow`)
 * for `.fs-feel-btn` elements without triggering React re-renders.
 */
export function getCursorFeelHandlers(strength = 5) {
  return {
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      if (!canUseCursorFeel(event)) return;
      const el = event.currentTarget;
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) return;

      const relX = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
      const relY = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height));
      const tx = (relX - 0.5) * 2 * strength;
      const ty = (relY - 0.5) * 2 * (strength * 0.75);

      el.style.setProperty('--fs-mx', `${(relX * 100).toFixed(1)}%`);
      el.style.setProperty('--fs-my', `${(relY * 100).toFixed(1)}%`);
      el.style.setProperty('--fs-tx', `${tx.toFixed(2)}px`);
      el.style.setProperty('--fs-ty', `${ty.toFixed(2)}px`);
      el.style.setProperty('--fs-glow', '1');
      el.dataset.feelActive = 'true';
    },
    onPointerLeave: (event: PointerEvent<HTMLElement>) => {
      resetCursorFeel(event.currentTarget);
    },
    onPointerCancel: (event: PointerEvent<HTMLElement>) => {
      resetCursorFeel(event.currentTarget);
    },
  };
}
