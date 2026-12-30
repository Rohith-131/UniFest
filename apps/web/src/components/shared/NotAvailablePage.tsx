import { Clock } from 'lucide-react';
import { EmptyState } from './EmptyState';

export function NotAvailablePage({
  title,
  section,
}: {
  title: string;
  section?: string;
}) {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-ink">{title}</h1>
        {section ? <p className="text-sm text-muted">{section}</p> : null}
      </div>
      <EmptyState
        icon={Clock}
        title="Not available yet"
        description={`${title} is planned for a later release slice and is not available yet.`}
      />
    </div>
  );
}
