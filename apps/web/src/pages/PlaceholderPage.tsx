import React from 'react';
import { NavLink, useParams } from 'react-router-dom';
import { FlaskConical } from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader.js';
import { PageState } from '@/components/layout/PageState.js';
import { Button } from '@/components/ui/button.js';

export const LabsPlaceholderPage: React.FC = () => (
  <div data-testid="labs-placeholder-page" className="space-y-6 p-4 sm:py-6">
    <PageHeader title="Labs" description="Hands-on networking labs grouped by module." />
    <PageState
      variant="empty"
      icon={<FlaskConical className="size-5" aria-hidden="true" />}
      title="Labs catalog coming next"
      message="The interactive lab list, lesson viewer, and terminal are arriving in the next step."
      action={
        <Button asChild variant="outline" size="sm">
          <NavLink to="/path">View Learning Path</NavLink>
        </Button>
      }
    />
  </div>
);

export const LabDetailPlaceholderPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  return (
    <div data-testid="lab-detail-placeholder-page" className="space-y-6 p-4 sm:py-6">
      <PageHeader
        title="Lab"
        description={id ? <span className="font-mono text-xs">{id}</span> : undefined}
      />
      <PageState
        variant="empty"
        icon={<FlaskConical className="size-5" aria-hidden="true" />}
        title="Lab workspace coming next"
        message="The lesson panel, terminal, topology diagram, and check runner are arriving in the next step."
        action={
          <Button asChild variant="outline" size="sm">
            <NavLink to="/path">Back to Learning Path</NavLink>
          </Button>
        }
      />
    </div>
  );
};
