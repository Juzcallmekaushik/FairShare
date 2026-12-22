interface BrandMarkProps {
  size?: 'sm' | 'md' | 'lg';
  variant?: 'default' | 'inverse';
  subtitle?: string;
  trademark?: boolean;
}

export function BrandMark({
  size = 'md',
  variant = 'default',
  trademark = false,
}: BrandMarkProps) {
  const isInverse = variant === 'inverse';

  const iconBoxClass =
    size === 'sm'
      ? 'w-7 h-7'
      : size === 'lg'
        ? 'w-10 h-10'
        : 'w-8 h-8 sm:w-9 sm:h-9';

  const wordmarkClass =
    size === 'sm'
      ? 'text-[15px]'
      : size === 'lg'
        ? 'text-[1.2rem]'
        : 'text-[1.08rem] sm:text-[1.18rem]';

  return (
    <span className="inline-flex items-center gap-2 min-w-0 select-none">
      {isInverse ? (
        <span
          className={`${iconBoxClass} rounded-xl bg-white p-1 flex items-center justify-center shadow-sm shrink-0`}
        >
          <img
            src="/logo.png?v=3"
            alt=""
            width={36}
            height={36}
            className="w-full h-full object-contain block"
            aria-hidden="true"
          />
        </span>
      ) : (
        <img
          src="/logo.png?v=3"
          alt=""
          width={40}
          height={40}
          className={`${iconBoxClass} object-contain shrink-0 block`}
          aria-hidden="true"
        />
      )}

      <span className="flex flex-col leading-none min-w-0">
        <span className={`${wordmarkClass} font-extrabold tracking-[-0.03em] leading-none`}>
          <span style={{ color: isInverse ? '#ffffff' : 'var(--text-primary)' }}>Fair</span>
          <span style={{ color: isInverse ? '#a7f3d0' : 'var(--brand)' }}>Share</span>
          {trademark && (
            <sup
              className="text-[0.58em] font-bold ml-[1px] -top-[0.45em] relative"
              style={{ color: isInverse ? 'rgba(255,255,255,0.75)' : 'var(--text-muted)' }}
            >
              ™
            </sup>
          )}
        </span>
      </span>
    </span>
  );
}
