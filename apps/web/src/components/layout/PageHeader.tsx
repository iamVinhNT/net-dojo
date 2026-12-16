import React, { useEffect } from 'react';

export interface PageHeaderProps {
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
}

/** The one page header of Environment, Labs and Path. */
export const PageHeader: React.FC<PageHeaderProps> = ({ title, description, actions }) => {
  useEffect(() => {
    if (typeof title === 'string' && title.trim().length > 0) {
      document.title = `${title} · Net Dojo`;
    }
  }, [title]);

  return (
    <header
      data-slot="page-header"
      className="flex flex-col gap-3 border-b border-border pb-5 sm:flex-row sm:items-end sm:justify-between"
    >
      <div className="min-w-0 space-y-1">
        <h1 className="font-display text-2xl font-semibold tracking-tight text-foreground">{title}</h1>
        {description && <p className="text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
};
