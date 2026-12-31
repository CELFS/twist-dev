import { useState } from 'react';
import { Archive, ArrowDownCircle, ArrowUpCircle, CirclePlus, Cloud, CloudDownload, CloudUpload, GitBranch, GitMerge } from 'lucide-react';
import { useLocale } from '@twist/i18n';
import type { GitAction, GitStatus, GraphBranch, Project } from '@twist/types';
import { HelpTip, IconButton, Modal, SelectMenu } from '@twist/ui';
import { BranchNameField } from './branch-name-field';
import { BranchStartMenu } from './branch-start-menu';
import { BranchPicker } from './branch-picker';
import type { Git } from './git-panel';
import { useGitRemote } from './git-remote';

export interface GraphActionsProps {
  checkoutNewBranch: boolean; saveCheckout: (checked: boolean) => void;
  git: Git; projects: Project[]; drafts: boolean; openGit: () => void; jump?: (id: number) => void;
}

const commands = [
  ['commitStaged', CirclePlus], ['pullBranch', ArrowDownCircle], ['pushBranch', ArrowUpCircle],
  ['fetchRemote', CloudDownload], ['branch', GitBranch], ['graphMerge', GitMerge], ['graphStash', Archive],
] as const;
type Command = typeof commands[number][0];
type Panel = Exclude<Command, 'commitStaged'> | 'switchBranch';
type Props = GraphActionsProps & { branches: GraphBranch[] };

export function graphActionsReady(git: Git) {
  const { status, project } = git;
  return git.enabled && !!project && !project.git?.scoped && !git.busy && !git.stale &&
    !!status?.history && status.hash === project.commit && status.head === project.branch;
}

export function GraphActions(props: Props) {
  const { t } = useLocale();
  const { git, openGit } = props;
  const { status, project, progress } = git;
  const [panel, show] = useState<Panel>();
  const { target, pullCount, pushCount, pullDiverged } = useGitRemote(git, props.drafts);
  const ready = graphActionsReady(git);
  const counts: Partial<Record<Command, number>> = ready && status ? {
    commitStaged: new Set(status.files.map(file => file.path)).size,
    pullBranch: pullCount, pushBranch: pushCount,
  } : {};
  return <div className="graph-actions" role="group" aria-label={t('git')}>
    {commands.map(([key, DefaultIcon]) => {
      const publish = key === 'pushBranch' && target?.publish;
      const Icon = publish ? CloudUpload : DefaultIcon;
      const operation = key === 'branch' ? 'createBranch' : key === 'graphMerge' ? 'mergeBranch' :
        key === 'graphStash' ? 'stashChanges' : key;
      const count = publish ? undefined : counts[key];
      const label = t(publish ? 'publishBranch' : key === 'branch' ? 'graphBranch' :
        key === 'pullBranch' && pullDiverged ? 'pullRebase' : key);
      return <IconButton key={key} label={count ? label + ' · ' + count : label}
        aria-haspopup={key === 'commitStaged' ? undefined : 'dialog'}
        loading={progress?.action === operation || (key === 'pushBranch' && progress?.action === 'publishBranch') ||
          (key === 'pullBranch' && progress?.action === 'pullRebase')}
        disabled={key === 'commitStaged' ? !git.enabled : !ready}
        onClick={event => {
          if (event.detail > 1) return;
          if (key === 'commitStaged') openGit();
          else if (ready) show(key);
        }}>
        <Icon size={15} aria-hidden />
        {!!count && <span className="graph-action-count" aria-hidden>{count}</span>}
      </IconButton>;
    })}
    {panel && status && project && <OperationPanel {...props} project={project} status={status}
      panel={panel} ready={ready} show={show} />}
  </div>;
}

export function branchOperationIssue(create: boolean, drafts: boolean, status: GitStatus, selected?: GraphBranch, current?: GraphBranch) {
  if (drafts) return 'branchDrafts';
  if (!create && status.files.length) return 'graphMergeDirty';
  if (!create && selected && (selected.oid === current?.oid || selected.relation?.behind === 0)) return 'graphAlreadyMerged';
  return '';
}

export function OperationPanel({ git, checkoutNewBranch, saveCheckout, projects, jump, project, status, drafts, branches, panel, ready, show, initialSource }: Props & {
  project: Project; status: GitStatus; panel: Panel; ready: boolean; show: (panel?: Panel) => void;
  initialSource?: string;
}) {
  const { t } = useLocale();
  const [initial] = useState({ history: status.history, version: status.version, projectVersion: project.version });
  const [name, rename] = useState('');
  const [source, choose] = useState(initialSource);
  const [folder, setFolder] = useState<string>();
  const [checkout, switchAfter] = useState(checkoutNewBranch);
  const [noFastForward, forceCommit] = useState(false);
  const [untracked, include] = useState(false);
  const [keepIndex, keep] = useState(false);
  const [remote, changeRemote] = useState(git.remoteName);
  const [rebaseVersion, selectRebase] = useState<string>();
  const controls = useGitRemote(git, drafts, remote);
  const { target, targets, canPull, canPush, canPublish, destination } = controls;
  const close = () => show();
  const { history: version, projectVersion } = initial;
  const stale = !ready || projectVersion !== project.version || version !== status.history ||
    (panel === 'graphStash' && initial.version !== status.version);
  function submit(action: GitAction) {
    if (stale) return;
    close();
    git.run(action);
  }
  if (panel === 'switchBranch') return <BranchPicker project={project} version={version} projects={projects}
    jump={jump} drafts={drafts} dirty={!!status.files.length} dismiss={close}
    switchTo={target => submit({ action: 'switchBranch', version, projectVersion, target })} />;

  let action: GitAction | undefined;
  let issue = '';
  let body: React.ReactNode;
  let label = t(panel);
  if (panel === 'branch' || panel === 'graphMerge') {
    const create = panel === 'branch';
    const candidates = create ? branches : branches.filter(b => !b.current);
    const current = branches.find(b => b.local && b.current);
    const prefix = folder ?? current?.name.slice(0, current.name.lastIndexOf('/') + 1) ?? '';
    const branchName = prefix + name;
    const duplicate = create && !!name && candidates.some(b => b.local && b.name === branchName);
    const selected = create && source === undefined ? current : candidates.find(b => b.target === source);
    const options = create ? [] : candidates.map(item => ({ value: item.target, label: item.name,
      leading: item.local ? <GitBranch size={14} /> : <Cloud size={14} />, trailing: <code>{item.oid.slice(0, 8)}</code> }));
    issue = branchOperationIssue(create, drafts, status, selected, current);
    if (!issue && !duplicate && selected && (!create || name.trim())) action = create ?
      { action: 'createBranch', version, projectVersion, name: branchName, target: selected.target, checkout: String(Number(checkout)) } :
      { action: 'mergeBranch', version, projectVersion, target: selected.target, noFastForward: String(Number(noFastForward)) };
    if (create) label = t('graphCreate');
    body = <>
      {create && <BranchNameField duplicate={duplicate} branches={branches} prefix={prefix} setPrefix={setFolder} name={name} rename={rename} />}
      <div className="graph-action-field">
        <span>{t(create ? 'graphStartAt' : 'graphMergeFrom')}</span>
        {create ? <BranchStartMenu branches={branches} selected={selected} choose={choose} /> :
          <SelectMenu label={t('graphMergeFrom')} value={selected?.target ?? t('graphChooseBranch')}
            search={{ label: t('findBranch'), empty: t('noMatches') }} options={options} onChange={choose} />}
        {selected && <code className="muted">{selected.oid.slice(0, 8)}</code>}
      </div>
      {initialSource && selected && (!create || name.trim()) && <div className="graph-action-field">
        <bdi>{selected.name}</bdi><span>→</span><bdi>{create ? branchName : status.head}</bdi>
      </div>}
      {create ? <label><input type="checkbox" checked={checkout} onChange={e => {
        switchAfter(e.target.checked);
        saveCheckout(e.target.checked);
      }} />{t('graphCheckout')}</label> :
        <div className="graph-action-field">
          <label><input type="checkbox" checked={noFastForward} onChange={e => forceCommit(e.target.checked)} />{t('graphMergeCommit')}</label>
          <HelpTip label={t('graphFastForwardHint')} />
        </div>}
    </>;
  } else if (panel === 'graphStash') {
    const files = status.files.filter(file => file.xy !== '.?' || untracked);
    if (drafts) issue = 'branchDrafts';
    else if (files.some(file => file.conflict)) issue = 'operationPending';
    else if (files.some(file => file.blocked || !(file.stamp || (file.old && !file.changes)))) issue = 'protectedFile';
    else if (files.length) action = { action: 'stashChanges', projectVersion, version: initial.version,
      message: name, untracked: String(Number(untracked)), keepIndex: String(Number(keepIndex)) };
    else if (!status.files.length) issue = 'graphNothingToStash';
    body = <>
      <label>{t('graphStashMessage')}<input autoFocus type="text" value={name} onChange={e => rename(e.target.value)} /></label>
      <label><input type="checkbox" checked={keepIndex} onChange={e => keep(e.target.checked)} />{t('graphKeepIndex')}</label>
      <label><input type="checkbox" checked={untracked} onChange={e => include(e.target.checked)} />{t('graphUntracked')}</label>
      <div className="graph-stash-files custom-scrollbar">
        {files.map(file => <div key={file.id}><code>{file.xy}</code><bdi>{file.old && file.old + ' → '}{file.path}</bdi></div>)}
      </div>
    </>;
  } else {
    const publish = panel === 'pushBranch' && target?.publish;
    const fetch = panel === 'fetchRemote';
    const pull = panel === 'pullBranch';
    const diverged = pull && controls.pullDiverged;
    const rebase = diverged && !!rebaseVersion && target?.version === rebaseVersion;
    const allowed = fetch || (pull ? canPull || (rebase && controls.canRebase) : publish ? canPublish : canPush);
    if (diverged) label = t(rebase ? 'pullRebase' : 'pullOptions');
    if (publish) label = t('publishBranch');
    if (!targets.length) issue = 'graphNoRemote';
    else if (remote && target?.name !== remote) issue = 'staleGit';
    else if (allowed && target?.version) action = {
      action: rebase ? 'pullRebase' : publish ? 'publishBranch' : panel, version: target.version, remote: target.name,
    };
    else issue = pull && drafts ? 'branchDrafts' : pull && status.files.length ? 'pullDirty' :
      controls.remoteIssue || (target?.version ? 'graphNoSync' : 'staleGit');
    const branch = pull ? target?.upstream && target.name + '/' + target.upstream :
      publish ? target.name + '/' + status.head : destination;
    body = <>
      {target && <div className="graph-action-field">
        <span>{t('remote')}</span>
        <SelectMenu label={t('remote')} value={target.name} options={targets.map(item => ({ value: item.name, label: item.name }))}
          onChange={name => { selectRebase(undefined); changeRemote(name); }} />
      </div>}
      {target && fetch && <span className="muted">{controls.fetched}</span>}
      {!fetch && branch && <bdi>{pull ? branch + ' → ' + status.head : status.head + ' → ' + branch}</bdi>}
      {diverged && branch && <>
        <label><input type="checkbox" checked={rebase} disabled={!controls.canRebase}
          onChange={event => selectRebase(event.target.checked ? target?.version : undefined)} />{t('pullRebase')}</label>
        {rebase && <p className="muted">{t('rebaseHint', { branch: status.head, upstream: branch })}</p>}
      </>}
    </>;
  }
  return <Modal title={panel === 'branch' ? t('graphBranch') : label} description={project.name + ' · ' + status.head + ' · ' + status.hash}
    closeLabel={t('close')} onDismiss={close} onOverlayClick={close}>
    <div className="graph-action-panel">
      {body}
      {(stale || issue) && <p role="status" className="muted">{t(stale ? 'staleGit' : issue)}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        {panel === 'branch' && !initialSource && <button type="button" className="action mr-auto" disabled={stale}
          onClick={() => show('switchBranch')}>{t('switchBranch')}</button>}
        <button type="button" className="action" onClick={close}>{t('cancel')}</button>
        <button type="button" className="action primary" disabled={stale || !action}
          onClick={event => { if (action && event.detail <= 1) submit(action); }}>{label}</button>
      </div>
    </div>
  </Modal>;
}
