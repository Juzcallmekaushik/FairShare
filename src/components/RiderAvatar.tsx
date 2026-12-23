import { getInitials } from '../lib/utils';

interface RiderAvatarProps {
  fullName: string;
  /** Retained for backwards compatibility; live verification photos are never shown as public profile pictures. */
  avatarUrl?: string | null;
  size?: 'sm' | 'md' | 'lg' | 'passport';
  isHost?: boolean;
  variant?: 'default' | 'inverse';
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<RiderAvatarProps['size']>, string> = {
  sm: 'w-9 h-9 rounded-full text-xs',
  md: 'w-11 h-11 rounded-full text-xs',
  lg: 'w-14 h-14 rounded-2xl text-lg',
  passport: 'w-16 h-16 rounded-2xl text-xl',
};

export function RiderAvatar({
  fullName,
  size = 'sm',
  isHost = false,
  variant = 'default',
  className = '',
}: RiderAvatarProps) {
  const sizeClass = SIZE_CLASSES[size];

  const colorStyle =
    variant === 'inverse'
      ? {
          backgroundColor: 'rgba(255, 255, 255, 0.18)',
          color: '#ffffff',
        }
      : isHost
        ? {
            backgroundColor: 'var(--brand)',
            color: 'var(--brand-text)',
          }
        : {
            backgroundColor: 'var(--bg-surface)',
            color: 'var(--text-primary)',
          };

  return (
    <div
      className={`${sizeClass} flex items-center justify-center font-extrabold shrink-0 select-none ${className}`}
      style={colorStyle}
      aria-hidden="true"
    >
      {getInitials(fullName)}
    </div>
  );
}
