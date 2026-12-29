import type { FC, ReactNode } from 'react';
import { unbroken } from '@plansays/text';

// The buttons that store what the file brought, below what went wrong the last time
export const SaveFooter: FC<{ problem: string | undefined; children: ReactNode }> = ({
  problem,
  children,
}) => {
  return (
    <div className="takeover-footer">
      {problem !== undefined && (
        <p role="alert" className="setup-hint">
          {unbroken(problem)}
        </p>
      )}
      {children}
    </div>
  );
};
