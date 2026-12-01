export function ConsoleIcon({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 18"
      width="24"
      height="18"
      fill="none"
      className={className}
    >
      <defs>
        <clipPath id="console-screen">
          <rect x="4" y="5" width="16" height="9" />
        </clipPath>
      </defs>
      <rect x="1" y="1" width="22" height="16" rx="3" stroke="currentColor" strokeWidth="1.5" />
      <g clipPath="url(#console-screen)">
        <g className="animate-console-scroll" fill="currentColor">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <rect key={i} x="4" y={5.5 + i * 4} width={i % 2 === 0 ? 12 : 8} height="1.6" rx="0.8" />
          ))}
        </g>
      </g>
    </svg>
  );
}
