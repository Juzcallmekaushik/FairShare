import { flushSync } from 'react-dom';

export type TransitionDirection = 'forward' | 'backward' | 'fade';

interface StartViewTransitionOptions {
  update: () => void;
  types?: string[];
}

interface ViewTransitionLike {
  finished: Promise<void>;
}

type DocumentWithVT = Document & {
  startViewTransition?: (
    cbOrOpts: (() => void) | StartViewTransitionOptions
  ) => ViewTransitionLike;
};

export function runViewTransition(
  update: () => void,
  direction: TransitionDirection = 'fade',
  onFinished?: () => void
) {
  if (typeof document === 'undefined') {
    update();
    return;
  }

  const doc = document as DocumentWithVT;
  const reducedMotion =
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  if (!doc.startViewTransition || reducedMotion) {
    update();
    if (onFinished) requestAnimationFrame(onFinished);
    return;
  }

  const root = document.documentElement;
  root.dataset.vtDir = direction;

  const commit = () => {
    flushSync(update);
  };

  let transition: ViewTransitionLike;
  try {
    transition = doc.startViewTransition({
      update: commit,
      types: [direction],
    });
  } catch {
    transition = doc.startViewTransition(commit);
  }

  transition.finished.finally(() => {
    delete root.dataset.vtDir;
    onFinished?.();
  });
}
