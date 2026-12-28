export type StatusTone = 'good' | 'warn' | 'off';

// Its row says the same in words
export const StatusDot = ({ tone }: { tone: StatusTone | undefined }) =>
  tone !== undefined && <span className="status-dot" data-tone={tone} aria-hidden="true" />;
