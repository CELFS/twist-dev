import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { AppWindow, ArrowRightLeft, Globe } from 'lucide-react';
import { routes } from '@twist/core';
import { useLocale } from '@twist/i18n';
import type { ClientKind, WorkspaceView } from '@twist/types';
import { IconButton, Spinner } from '@twist/ui';

const icons = { web: Globe, desktop: AppWindow };

async function transfer(target: ClientKind, data: { ticket: string } | { view: WorkspaceView }) {
  const response = await fetch(routes.switchClient, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(12000),
    headers: { 'Content-Type': 'application/json', 'X-Twist-Dev': '1' },
    body: JSON.stringify({ target, ...data }),
  });
  if (!response.ok) throw new Error('consoleFailed');
  return response;
}

export function ClientSwitch({ client, ticket, connected, saving, privateDraft, capture, resume, onBusy }: {
  client: ClientKind; ticket?: string; connected: boolean; saving: boolean; privateDraft?: string;
  capture: () => WorkspaceView; resume: (view: WorkspaceView) => void;
  onBusy: (busy: boolean) => void;
}) {
  const { t } = useLocale();
  const target = client === 'desktop' ? 'web' : 'desktop';
  const Icon = icons[target];
  const claimed = useRef('');
  const [opening, setOpening] = useState(false);
  const [failed, setFailed] = useState(false);
  const [incoming, setIncoming] = useState<{ ticket: string; view: WorkspaceView }>();
  const [received, setReceived] = useState<string>();
  const transferring = opening || !!incoming || (!!ticket && ticket !== received);
  useLayoutEffect(() => onBusy(transferring), [onBusy, transferring]);
  const apply = useEffectEvent(resume);
  useEffect(() => {
    if (!connected || !ticket || claimed.current === ticket) return;
    claimed.current = ticket;
    setIncoming(undefined);
    setFailed(false);
    void transfer(client, { ticket }).then(response => response.json()).then(view => {
      if (claimed.current === ticket) setIncoming({ ticket, view });
    }).catch(() => { if (claimed.current === ticket) setFailed(true); })
      .finally(() => { if (claimed.current === ticket) setReceived(ticket); });
  }, [client, connected, ticket]);
  useLayoutEffect(() => {
    if (!incoming || incoming.ticket !== ticket || !connected || saving) return;
    function ready() {
      if (document.querySelector('[role="dialog"]')) return false;
      apply(incoming!.view);
      setIncoming(undefined);
      return true;
    }
    if (ready()) return;
    const observer = new MutationObserver(() => { if (ready()) observer.disconnect(); });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [incoming, ticket, connected, saving]);
  async function open() {
    setOpening(true);
    setFailed(false);
    try { await transfer(target, { view: capture() }); }
    catch { setFailed(true); }
    finally { setOpening(false); }
  }
  return <>
    <IconButton className="icon-button client-switch" label={privateDraft ? privateDraft + ' · ' + t('saveBeforeRestore') : t('switchClient', { target: t(target) })}
      disabled={!connected || opening || saving || !!privateDraft} aria-busy={opening} onClick={open}>
      <Icon size={17} aria-hidden />
      {opening ? <Spinner size={14} /> : <ArrowRightLeft size={14} aria-hidden />}
    </IconButton>
    {failed && <span role="alert" className="error truncate text-xs" title={t('consoleFailed')}>{t('consoleFailed')}</span>}
  </>;
}
