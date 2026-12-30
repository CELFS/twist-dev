import { useEffect, useState } from 'react';
import { Braces, Check, FolderGit2, GitBranch, GitFork, Terminal } from 'lucide-react';
import { useLocale } from '@twist/i18n';
import { UpdateCard } from './update-card';

declare const TWIST_VERSION: string;

export function useIntroduction() {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (TWIST_VERSION !== '0.1.76' || !window.twistUpdate) return;
    const key = 'twist.update.introduction.' + TWIST_VERSION;
    let active = true;
    void navigator.locks.request(key, () => {
      if (!active || localStorage.getItem(key)) return;
      localStorage.setItem(key, '1');
      setVisible(true);
    }).catch(() => {});
    return () => { active = false; };
  }, []);
  return [visible, () => setVisible(false)] as const;
}

export function OpenSourceCard({ onDismiss }: { onDismiss: () => void }) {
  const { t } = useLocale();
  return <UpdateCard introduction label={t('updateVersion', { version: TWIST_VERSION })}
    title={t('openSourceTitle')} summary={t('openSourceSummary')} onDismiss={onDismiss} feature={
      <div className="update-art" aria-hidden>
        <div className="update-workspace">
          <div className="update-projects">
            <div><img src="/twist-dev.svg" width="22" height="22" alt="" />Twist Dev</div>
            <div><FolderGit2 size={15} /><i /></div>
            <div><FolderGit2 size={15} /><i /></div>
            <div><FolderGit2 size={15} /><i /></div>
          </div>
          <div className="update-editor">
            <div><GitBranch size={14} /><i /><GitFork size={14} /></div>
            <div><Braces size={16} /><i /><i /></div>
            <div><Terminal size={15} /><i /><Check size={14} /></div>
          </div>
        </div>
        <span>MIT</span>
      </div>
    } />;
}
