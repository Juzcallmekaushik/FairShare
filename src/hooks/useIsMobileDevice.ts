import { useEffect, useState } from 'react';

function detectIsMobile(): boolean {
  if (typeof window === 'undefined') return false;
  const isNarrowViewport = window.matchMedia('(max-width: 767px)').matches;
  const isCoarseTouch =
    window.matchMedia('(pointer: coarse)').matches &&
    window.matchMedia('(max-width: 1024px)').matches;
  const isStandalonePwa =
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
  return isNarrowViewport || isCoarseTouch || isStandalonePwa;
}

export function useIsMobileDevice(): boolean {
  const [isMobile, setIsMobile] = useState<boolean>(detectIsMobile);

  useEffect(() => {
    const queries = [
      window.matchMedia('(max-width: 767px)'),
      window.matchMedia('(pointer: coarse)'),
      window.matchMedia('(max-width: 1024px)'),
      window.matchMedia('(display-mode: standalone)'),
    ];

    const sync = () => setIsMobile(detectIsMobile());
    queries.forEach((mq) => mq.addEventListener('change', sync));
    window.addEventListener('resize', sync);

    return () => {
      queries.forEach((mq) => mq.removeEventListener('change', sync));
      window.removeEventListener('resize', sync);
    };
  }, []);

  return isMobile;
}
