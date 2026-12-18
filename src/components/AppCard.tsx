'use client';

import { useState } from 'react';
import {
  ExternalLink,
  GitBranch,
  History,
  ListPlus,
  MoreVertical,
  OctagonX,
  Rocket,
  Square,
} from 'lucide-react';
import { AppHistory } from '@/components/AppHistory';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ConsoleIcon } from './ConsoleIcon';
import { LogViewer } from './LogViewer';
import { MaintenanceControl } from './MaintenanceControl';
import type { MaintenanceStatus } from '@/lib/maintenance';

const DEPLOY_COLORS: Record<string, string> = {
  running: 'bg-amber-700',
  success: 'bg-green-800',
  failed: 'bg-red-800',
  cancelled: 'bg-zinc-600',
};
const SERVICE_COLORS = {
  up: 'bg-green-800',
  error: 'bg-amber-700',
  down: 'bg-red-800',
};

export type RunInfo = {
  id: string;
  batchId: string;
  status: string;
  startedAt: number | null;
};
export type AppInfo = {
  id: string;
  name: string;
  url: string | null;
  selfDeploy: boolean;
  maintenance?: MaintenanceStatus;
  repos: { name: string; url: string }[];
  version:
    | { ok: true; data: Record<string, unknown> }
    | { ok: false; error: string };
  activeRun: RunInfo | null;
  lastRun: RunInfo | null;
};

type Props = {
  app: AppInfo;
  selected: boolean;
  onSelect: (checked: boolean) => void;
  onDeploy: () => void;
  queueDeploy?: boolean;
  onStopService: () => void;
  onStopDeployment: (runId: string) => void;
  onMaintenanceChange: () => void | Promise<void>;
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

function formatValue(v: unknown): string {
  if (typeof v !== 'string' || !ISO_DATE.test(v)) return String(v);
  const d = new Date(v);
  const month = d.toLocaleString('en-US', { month: 'short' }).toLowerCase();
  const time = d.toLocaleTimeString('en-US');
  return `${d.getDate()}-${month}-${d.getFullYear()}, ${time}`;
}

export function serviceState(
  version: AppInfo['version'],
): 'up' | 'error' | 'down' {
  if (version.ok) return 'up';
  return /^HTTP |^Unexpected/.test(version.error) ? 'error' : 'down';
}

export function AppCard({
  app,
  selected,
  onSelect,
  onDeploy,
  queueDeploy,
  onStopService,
  onStopDeployment,
  onMaintenanceChange,
}: Props) {
  const [logsRunId, setLogsRunId] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const current = app.activeRun ?? app.lastRun;
  const status = current?.status ?? 'idle';
  const service = serviceState(app.version);

  return (
    <Card
      className='mb-3 gap-0 px-4 py-3'
      data-testid={`app-${app.id}`}>
      <div className='flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between'>
        <label className='flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1.5 font-semibold'>
          {!app.selfDeploy && (
            <Checkbox
              aria-label={`Select ${app.name}`}
              checked={selected}
              onCheckedChange={(v) => onSelect(v === true)}
            />
          )}
          {app.name}
          <Badge
            className={`text-white ${DEPLOY_COLORS[status] ?? 'bg-secondary'}`}
            data-testid='status'
            title='Deployment status'>
            Deployment: {status}
          </Badge>
          {app.maintenance?.configured && app.maintenance.enabled && (
            <Badge className='bg-amber-700 text-white' title='Public access is closed; home network access is allowed'>
              Under construction
            </Badge>
          )}
          <Badge
            className={`text-white ${SERVICE_COLORS[service]}`}
            data-testid='service-status'
            title='Service status'>
            Service: {service}
          </Badge>
        </label>
        <div className='flex flex-wrap items-center gap-2'>
          {(app.activeRun || logsRunId) && (
            <Button
              variant='outline'
              onClick={() =>
                setLogsRunId((id) =>
                  !app.activeRun || id === app.activeRun.id
                    ? null
                    : app.activeRun.id,
                )
              }>
              <ConsoleIcon className='text-green-400' />
              {!app.activeRun ? 'Close logs' : 'Logs'}
            </Button>
          )}
          {app.activeRun ? (
            !app.selfDeploy && (
              <Button
                variant='destructive'
                onClick={() => onStopDeployment(app.activeRun!.id)}>
                <Square />
                <span className='max-sm:sr-only'>Stop deployment</span>
              </Button>
            )
          ) : (
            <>
              {service !== 'down' && !app.selfDeploy && (
                <Button
                  variant='destructive'
                  onClick={onStopService}>
                  <OctagonX />
                  <span className='max-sm:sr-only'>Stop service</span>
                </Button>
              )}
              <Button
                onClick={onDeploy}
                title={queueDeploy ? 'Add to queue' : 'Deploy'}
                className='max-sm:size-9 max-sm:px-0'>
                {queueDeploy ? <ListPlus /> : <Rocket />}
                <span className='max-sm:sr-only'>
                  {queueDeploy ? 'Add to queue' : 'Deploy'}
                </span>
              </Button>
            </>
          )}
          {(app.url || app.repos.length > 0 || (!app.selfDeploy && app.id !== 'shipyard')) && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant='outline'
                  size='icon'
                  title='More'
                  aria-label={`${app.name} more actions`}>
                  <MoreVertical />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                {app.url && (
                  <DropdownMenuItem asChild>
                    <a
                      href={app.url}
                      target='_blank'
                      rel='noopener noreferrer'>
                      <ExternalLink />
                      Open app
                    </a>
                  </DropdownMenuItem>
                )}
                {!app.selfDeploy && app.id !== 'shipyard' && (
                  <MaintenanceControl id={app.id} name={app.name} status={app.maintenance} onChange={onMaintenanceChange} />
                )}
                {app.repos.length > 0 && (
                  <DropdownMenuLabel>GitHub</DropdownMenuLabel>
                )}
                {app.repos.map((repo) => (
                  <DropdownMenuItem
                    key={repo.url}
                    asChild>
                    <a
                      href={repo.url}
                      target='_blank'
                      rel='noopener noreferrer'>
                      <GitBranch />
                      {repo.name}
                    </a>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {current && (
            <Button
              variant='outline'
              size='icon'
              title='Run history'
              aria-label={`${app.name} history`}
              onClick={() => setShowHistory(true)}>
              <History />
            </Button>
          )}
        </div>
      </div>
      <div className='mt-2 flex flex-wrap gap-x-3.5 gap-y-1 break-words text-sm text-muted-foreground'>
        {app.version.ok ? (
          Object.entries(app.version.data)
            .filter(([, v]) => typeof v !== 'object')
            .map(([k, v]) => (
              <span
                key={k}
                className='min-w-0 break-all'>
                {k}: {formatValue(v)}
              </span>
            ))
        ) : (
          <span>/version unavailable: {app.version.error}</span>
        )}
      </div>
      {!app.activeRun &&
        app.lastRun?.status === 'cancelled' &&
        app.lastRun.startedAt && (
          <div className='mt-1.5 text-sm text-amber-400'>
            Cancelled, state unknown. Check the version above.
          </div>
        )}
      {logsRunId && (
        <LogViewer
          key={logsRunId}
          runId={logsRunId}
        />
      )}
      <Dialog
        open={showHistory}
        onOpenChange={setShowHistory}>
        <DialogContent className='flex max-h-[85vh] flex-col p-4 sm:max-w-3xl sm:p-6'>
          <DialogHeader>
            <DialogTitle>{app.name} history</DialogTitle>
            <DialogDescription className='sr-only'>
              Past runs of {app.name}
            </DialogDescription>
          </DialogHeader>
          <div className='min-h-0 flex-1 overflow-y-auto'>
            <AppHistory appId={app.id} />
          </div>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
