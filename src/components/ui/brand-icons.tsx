/** Brand marks, lucide-react no longer ships third-party logos. */

type Props = { className?: string };

/**
 * The Lemon Learning mark: a lemon drawn at 45 degrees with a pine leaf.
 * Colours are inlined rather than themed because the mark must stay the same
 * lemon on light and dark chrome alike.
 */
export function LemonMark({ className }: Props) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden className={className}>
      <path
        d="M7.1 26.7c-3.5-3.5-2.9-9.9 1.6-14.4 4.4-4.4 10.9-5.1 14.4-1.6l2.5-.6-.6 2.5c3.5 3.5 2.8 10-1.6 14.4-4.5 4.5-10.9 5.1-14.4 1.6l-2.5.6.6-2.5Z"
        fill="#f0d321"
      />
      <path
        d="M18.9 6.9c1.5-3.2 4.4-5 7.7-4.9-.4 3.3-2.7 5.8-6.2 6.4l-1.5-1.5Z"
        fill="#2a6a47"
      />
      <path
        d="M10.5 23.9a1.1 1.1 0 0 1-.8-1.9c.5-.5 1.2-1 2-1.4a1.1 1.1 0 0 1 1 2c-.7.3-1.2.7-1.5 1a1.1 1.1 0 0 1-.7.3Z"
        fill="#fdfae8"
        opacity=".85"
      />
    </svg>
  );
}

export function LinkedinIcon({ className }: Props) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden className={className}>
      <path d="M4.98 3.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5ZM3 9h4v12H3V9Zm6.5 0h3.83v1.64h.05c.53-1 1.84-2.06 3.79-2.06 4.05 0 4.8 2.67 4.8 6.14V21h-4v-5.5c0-1.31-.02-3-1.83-3-1.83 0-2.11 1.43-2.11 2.9V21h-4V9Z" />
    </svg>
  );
}

export function FacebookIcon({ className }: Props) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden className={className}>
      <path d="M13.5 21v-8h2.7l.4-3.1h-3.1V7.9c0-.9.25-1.5 1.55-1.5H16.7V3.63A21 21 0 0 0 14.28 3.5c-2.4 0-4.03 1.47-4.03 4.15V9.9H7.5V13h2.75v8h3.25Z" />
    </svg>
  );
}

export function YoutubeIcon({ className }: Props) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden className={className}>
      <path d="M21.6 7.2a2.5 2.5 0 0 0-1.76-1.77C18.25 5 12 5 12 5s-6.25 0-7.84.43A2.5 2.5 0 0 0 2.4 7.2 26.2 26.2 0 0 0 2 12a26.2 26.2 0 0 0 .4 4.8 2.5 2.5 0 0 0 1.76 1.77C5.75 19 12 19 12 19s6.25 0 7.84-.43a2.5 2.5 0 0 0 1.76-1.77A26.2 26.2 0 0 0 22 12a26.2 26.2 0 0 0-.4-4.8ZM10 15.02V8.98L15.2 12 10 15.02Z" />
    </svg>
  );
}

export function WhatsappIcon({ className }: Props) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden className={className}>
      <path d="M12.04 2a9.9 9.9 0 0 0-8.5 14.94L2 22l5.2-1.5A9.9 9.9 0 1 0 12.04 2Zm0 1.8a8.1 8.1 0 1 1-4.1 15.06l-.3-.18-3.08.89.9-3-.2-.31A8.1 8.1 0 0 1 12.05 3.8Zm-3.1 4.1c-.16 0-.42.06-.64.3-.22.24-.85.83-.85 2.02s.87 2.34.99 2.5c.12.16 1.7 2.7 4.2 3.68 2.08.82 2.5.66 2.95.62.45-.04 1.45-.59 1.66-1.17.2-.57.2-1.06.14-1.16-.06-.1-.22-.16-.46-.28-.24-.12-1.45-.72-1.67-.8-.22-.08-.39-.12-.55.12-.16.24-.63.8-.77.96-.14.16-.28.18-.52.06-.24-.12-1.03-.38-1.96-1.21-.72-.65-1.21-1.45-1.35-1.69-.14-.24-.02-.37.1-.49.11-.11.24-.28.36-.42.12-.14.16-.24.24-.4.08-.16.04-.3-.02-.42-.06-.12-.55-1.33-.75-1.82-.2-.47-.4-.4-.55-.41h-.47Z" />
    </svg>
  );
}
