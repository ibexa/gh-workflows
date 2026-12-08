const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const test = require('node:test');

function readWorkflow(name) {
  return JSON.parse(execFileSync('ruby', [
    '-ryaml', '-rjson', '-e', 'puts JSON.generate(YAML.load_file(ARGV[0]))',
    path.join(__dirname, '../.github/workflows', name)
  ], { encoding: 'utf8' }));
}

const workflow = readWorkflow('raptor-pr-checks.yml');
const caller = readWorkflow('raptor-required-pr-checks.yml');
const steps = workflow.jobs['check-up-to-date'].steps;
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const scripts = Object.fromEntries(steps.map(step => [
  step.id, new AsyncFunction('github', 'context', 'core', 'process', step.with.script)
]));
const head = 'a'.repeat(40);
const base = 'b'.repeat(40);
const latestBase = 'c'.repeat(40);
const requiredContext = 'Raptor / PR branch up to date';

function harness(eventName = 'pull_request_target') {
  const state = {
    statuses: [], outputs: {}, summaries: [], comparisons: [],
    current: { state: 'open', head: { sha: head }, base: { ref: 'main' } },
    comparison: { behind_by: 0, status: 'ahead' }
  };
  const context = {
    eventName, repo: { owner: 'ibexa', repo: 'target-repository' },
    serverUrl: 'https://github.com', runId: 123,
    payload: eventName === 'merge_group'
      ? { merge_group: { head_sha: head, base_sha: base } }
      : { pull_request: {
        number: 7, head: { sha: head },
        base: { sha: base, ref: 'main', repo: { full_name: 'ibexa/target-repository' } }
      } }
  };
  const github = { rest: {
    pulls: { get: async () => ({ data: state.current }) },
    repos: {
      createCommitStatus: async params => {
        if (state.statusError) throw new Error('Status API denied');
        state.statuses.push(params);
        return { data: { ...params, id: state.statuses.length } };
      },
      getBranch: async params => {
        assert.equal(params.branch, 'main');
        if (state.branchError) throw new Error('Branch API denied');
        return { data: { commit: { sha: latestBase } } };
      },
      compareCommitsWithBasehead: async params => {
        state.comparisons.push(params);
        if (state.compareError) throw new Error('Compare API denied');
        return { data: state.comparison };
      }
    }
  } };
  const core = {
    setOutput: (key, value) => { state.outputs[key] = value; },
    info: () => {},
    summary: {
      addHeading() { return this; },
      addTable(rows) { state.summaries.push(rows); return this; },
      async write() {}
    }
  };
  const execute = (id, extra = {}) => scripts[id](github, context, core, { env: {
    HEAD_SHA: state.outputs['head-sha'], BASE_SHA: state.outputs['base-sha'],
    STATUS_CONTEXT: state.outputs['status-context'], ...extra
  } });
  return { state, context, execute };
}

test('PR status targets immutable head, compares live base, and records terminal ID', async () => {
  const { state, execute } = harness();
  await execute('prepare');
  await execute('compare');
  await execute('finish', { JOB_STATUS: 'success', COMPARE_OUTCOME: 'success' });
  assert.deepEqual(state.statuses.map(status => status.state), ['pending', 'success']);
  for (const status of state.statuses) {
    assert.equal(status.sha, head);
    assert.equal(status.context, requiredContext);
    assert.equal(status.repo, 'target-repository');
    assert.equal(status.target_url, 'https://github.com/ibexa/target-repository/actions/runs/123');
  }
  assert.equal(state.comparisons[0].basehead, `${latestBase}...${head}`);
  assert.equal(state.outputs['status-id'], '2');
  assert.ok(state.summaries[0].some(row => row[0] === 'Status ID (per API submission)' && row[1] === '2'));
});

test('merge-group status targets queue head and uses event base', async () => {
  const { state, execute } = harness('merge_group');
  state.comparison.status = 'identical';
  await execute('prepare');
  await execute('compare');
  await execute('finish', { JOB_STATUS: 'success', COMPARE_OUTCOME: 'success' });
  assert.equal(state.comparisons[0].basehead, `${base}...${head}`);
  assert.equal(state.statuses[1].sha, head);
  assert.equal(state.statuses[1].state, 'success');
});

test('ruleset pull_request payload is handled without falling back to github.sha', async () => {
  const { state, execute } = harness('pull_request');
  await execute('prepare');
  assert.equal(state.statuses[0].sha, head);
});

test('outdated, divergent, and incomplete comparisons fail and publish failure', async () => {
  for (const comparison of [
    { behind_by: 1, status: 'behind' }, { behind_by: 1, status: 'diverged' },
    { behind_by: 0, status: 'diverged' }, {}
  ]) {
    const { state, execute } = harness();
    state.comparison = comparison;
    await execute('prepare');
    await assert.rejects(execute('compare'), /NOT up to date/);
    await execute('finish', { JOB_STATUS: 'failure', COMPARE_OUTCOME: 'failure' });
    assert.equal(state.statuses[1].state, 'failure');
  }
});

test('stale head, retargeted and closed PRs fail without comparing a newer commit', async () => {
  for (const mutate of [
    state => { state.current.head.sha = 'd'.repeat(40); },
    state => { state.current.base.ref = 'other'; },
    state => { state.current.state = 'closed'; }
  ]) {
    const { state, execute } = harness();
    mutate(state);
    await execute('prepare');
    await assert.rejects(execute('compare'), /changed or closed/);
    await execute('finish', { JOB_STATUS: 'failure', COMPARE_OUTCOME: 'failure' });
    assert.equal(state.comparisons.length, 0);
    assert.equal(state.statuses[1].sha, head);
    assert.equal(state.statuses[1].state, 'failure');
  }
});

test('cancellation, skipped comparison, and other failures never publish success', async () => {
  for (const [job, comparison] of [
    ['cancelled', 'success'], ['cancelled', 'cancelled'],
    ['success', 'skipped'], ['failure', 'success'], ['success', 'failure']
  ]) {
    const { state, execute } = harness();
    await execute('prepare');
    await execute('finish', { JOB_STATUS: job, COMPARE_OUTCOME: comparison });
    assert.equal(state.statuses[1].state, 'failure');
  }
});

test('API failures propagate rather than becoming successful checks', async () => {
  for (const failure of ['branchError', 'compareError']) {
    const { state, execute } = harness();
    await execute('prepare');
    state[failure] = true;
    await assert.rejects(execute('compare'), /API denied/);
    await execute('finish', { JOB_STATUS: 'failure', COMPARE_OUTCOME: 'failure' });
    assert.equal(state.statuses[1].state, 'failure');
  }
  const { state, execute } = harness();
  state.statusError = true;
  await assert.rejects(execute('prepare'), /API denied/);
  assert.equal(state.outputs['head-sha'], undefined);
  state.statusError = false;
  await execute('prepare');
  state.statusError = true;
  await assert.rejects(execute('finish'), /API denied/);
  assert.equal(state.statuses.at(-1).state, 'pending');
});

test('unsupported events, invalid SHAs and foreign repositories cannot post statuses', async () => {
  for (const mutate of [
    context => { context.eventName = 'push'; },
    context => { delete context.payload.pull_request; },
    context => { context.payload.pull_request.head.sha = 'refs/pull/7/merge'; },
    context => { context.payload.pull_request.base.repo.full_name = 'other/repo'; }
  ]) {
    const { state, context, execute } = harness();
    mutate(context);
    await assert.rejects(execute('prepare'));
    assert.equal(state.statuses.length, 0);
  }
});

test('write-capable workflows remain API-only and finalize after failures', () => {
  assert.equal(workflow.permissions.statuses, 'write');
  assert.equal(caller.permissions.statuses, 'write');
  assert.equal(caller.jobs['check-up-to-date'].secrets, undefined);
  for (const step of steps) {
    assert.match(step.uses, /^actions\/github-script@[0-9a-f]{40}$/);
    assert.equal(step.run, undefined);
  }
  assert.match(steps.find(step => step.id === 'finish').if, /always\(\)/);
  const events = caller.on || caller.true;
  assert.ok(Object.hasOwn(events, 'pull_request_target'));
  assert.ok(Object.hasOwn(events, 'merge_group'));
  assert.equal(caller.concurrency['cancel-in-progress'], false);
});
