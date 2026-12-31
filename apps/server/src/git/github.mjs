import { gitOperation, operationCommand } from './operation.ts';
import { execFile } from 'node:child_process';
import { hash } from 'node:crypto';
import { promisify } from 'node:util';
import { githubRepositoryName } from '@twist/core';
import { config, remoteState, runRemote, TargetError } from './remote.mjs';

const run = promisify(execFile);
const fields = 'id nameWithOwner visibility owner { id login }';
const create = `mutation($owner:ID!, $name:String!, $visibility:RepositoryVisibility!) {
  createRepository(input:{ownerId:$owner, name:$name, visibility:$visibility}) { repository { ${fields} } }
}`;
const read = `query($login:String!, $name:String!) {
  viewer { id login }
  repository(owner:$login, name:$name) { ${fields} }
}`;

function requireTarget(condition, key = 'remoteChanged') {
  if (!condition) throw new TargetError(key);
}

// Use the local CLI account for both the API and Git, without requesting or persisting a token.
export function githubEnvironment(env) {
  for (const key of Object.keys(env)) {
    if (/^(?:GH_TOKEN|GITHUB_TOKEN|GH_HOST|GH_DEBUG|GH_REPO|GH_FORCE_TTY)$/i.test(key)) delete env[key];
  }
  return Object.assign(env, { GH_PROMPT_DISABLED:'1', GH_NO_UPDATE_NOTIFIER:'1', GH_NO_EXTENSION_UPDATE_NOTIFIER:'1' });
}

async function gh(args, signal) {
  const env = githubEnvironment({ ...process.env });
  if (gitOperation.getStore()) {
    const { stdout } = await operationCommand('gh', args, { env, timeout:30000 });
    return stdout.toString().trim();
  }
  const { stdout } = await run('gh', args, {
    env, signal, timeout:30000, windowsHide:true, maxBuffer:65536,
  });
  return stdout.trim();
}

async function api(query, variables, signal) {
  const params = Object.entries({ query, ...variables }).flatMap(([key, value]) => ['-f', key + '=' + value]);
  const result = JSON.parse(await gh(['api', '--hostname', 'github.com', 'graphql', ...params], signal));
  requireTarget(!result.errors?.length && result.data);
  return result.data;
}

export async function githubAccount(request, signal) {
  try {
    const { viewer } = await api('query { viewer { id login } }', {}, signal);
    const protocol = await gh(['config', 'get', 'git_protocol', '--host', 'github.com'], signal);
    const { id, login } = viewer;
    requireTarget(typeof id === 'string' && id && typeof login === 'string' && /^[\w-]+$/.test(login) &&
      ['ssh', 'https'].includes(protocol));
    const proof = hash('sha256', JSON.stringify([request.projectVersion, request.version, id, login, protocol]));
    return { id, login, protocol, proof };
  } catch (error) {
    throw new TargetError(error.code === 'ENOENT' ? 'githubCliMissing' : 'githubAccountUnavailable');
  }
}

export async function publishGitHub(request, git, network, inspect) {
  const { name, visibility } = request;
  requireTarget(githubRepositoryName(name), 'githubInvalidName');
  requireTarget(['private', 'public'].includes(visibility), 'invalidRequest');
  const { id, login, protocol, proof } = await githubAccount(request);
  requireTarget(proof === request.proof && login === request.login, 'githubAccountChanged');
  const fullName = login + '/' + name;
  const url = (protocol === 'ssh' ? 'git@github.com:' : 'https://github.com/') + fullName + '.git';
  const matches = repo => repo?.id && repo.owner?.id === id && repo.owner.login === login &&
    repo.nameWithOwner === fullName && repo.visibility === visibility.toUpperCase();

  async function unbound() {
    const { state } = await inspect();
    const branch = 'branch.' + state.head + '.';
    requireTarget(!(await config(git, branch + 'merge')).length);
    for (const key of [branch + 'remote', branch + 'pushRemote', 'remote.pushDefault']) {
      const values = await config(git, key);
      requireTarget(!values.length || values.length === 1 && values[0] === 'origin');
    }
    // --get-url expands insteadOf locally, without connecting to the remote.
    requireTarget(await git(['ls-remote', '--get-url', '--', url]) === url + '\n');
    const rewrites = await git(['config', '--null', '--get-regexp', '^url\\..*\\.pushinsteadof$']).catch(error => {
      if (error.code === 1) return '';
      throw error;
    });
    requireTarget(!rewrites.split('\0').some(entry => entry && url.startsWith(entry.slice(entry.indexOf('\n') + 1))));
    requireTarget(!await git(['for-each-ref', '--format=%(refname)', 'refs/remotes/origin/' + state.head]));
    await inspect();
  }
  await unbound();

  let created;
  try {
    const result = await api(create, { owner:id, name, visibility:visibility.toUpperCase() });
    created = result.createRepository.repository;
    requireTarget(matches(created));
  } catch (error) {
    if (/already exists|name already taken/i.test(String(error.stdout) + String(error.stderr))) throw new TargetError('githubNameTaken');
    throw new TargetError('githubCreateUnknown');
  }

  async function verifyRepository() {
    const { viewer, repository } = await api(read, { login, name });
    requireTarget(viewer.id === id && viewer.login === login && matches(repository) && repository.id === created.id);
  }
  let failure = 'githubCreatedOnly';
  try {
    await verifyRepository();
    await unbound();
    failure = 'githubBindingUnknown';
    await git(['remote', 'add', '--', 'origin', url]);
    async function bound() {
      const current = await inspect(true);
      for (const flags of [[], ['--push']]) {
        requireTarget(await git(['remote', 'get-url', ...flags, '--all', '--', 'origin']) === url + '\n');
      }
      return current;
    }
    const current = await bound();
    failure = 'githubBoundOnly';
    const { targets } = await remoteState(current.tree, current.state, git);
    const target = targets[0];
    requireTarget(targets.length === 1 && target.name === 'origin' && target.publish);
    await runRemote({ action:'publishBranch', remote:'origin', version:target.version }, git, bound, undefined, {
      verify:verifyRepository,
      network:async args => {
        if (args[0] === 'ls-remote') return network(args, protocol);
        failure = 'githubPushUnknown';
        try {
          return await network(args, protocol);
        } catch (error) {
          if (/^!\t/m.test(String(error.stdout))) failure = 'githubPushRejected';
          throw error;
        }
      },
    });
    failure = 'githubTrackingFailed';
    const { state } = await bound();
    requireTarget(state.upstream === 'origin/' + state.head);
  } catch (error) {
    if (error instanceof TargetError && error.message === 'trackingFailed') failure = 'githubTrackingFailed';
    if (error instanceof TargetError && error.message === 'alreadyPublished') failure = 'githubBranchTaken';
    throw new TargetError(failure, { cause:error });
  }
}
