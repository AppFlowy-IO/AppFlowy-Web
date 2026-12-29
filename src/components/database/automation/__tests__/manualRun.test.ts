import { ruleApi } from '@/application/services/js-services/http/automation-api';
import { configuredServerUrl } from '@/utils/server-info';

import { runManual } from '../manualRun';

jest.mock('@/application/services/js-services/http/automation-api', () => ({
  ...jest.requireActual('@/application/services/js-services/http/automation-api'),
  ruleApi: { run: jest.fn() },
}));
jest.mock('@/utils/server-info', () => ({ configuredServerUrl: jest.fn() }));

const server = jest.mocked(configuredServerUrl);
const run = jest.mocked(ruleApi.run);
const job = {
  viewer: 'alice',
  workspace: 'team',
  database: 'reports',
  rule: 'publish',
  revision: 5,
  row: '11111111-0ef1-490c-884a-df8dfee92f98',
};

beforeEach(() => {
  jest.resetAllMocks();
  server.mockReturnValue('https://cloud.example');
  run.mockResolvedValue('accepted');
});

it('shares one active POST and only retries its exact account, location, revision and row', async () => {
  let reject!: (error: Error) => void;

  run.mockImplementationOnce(
    () =>
      new Promise((_, fail) => {
        reject = fail;
      })
  );
  const first = runManual(job);

  expect(runManual(job)).toBe(first);
  expect(run).toHaveBeenCalledTimes(1);
  reject(new Error('Response lost'));
  await expect(first).rejects.toThrow('Response lost');
  const original = run.mock.calls[0][5];

  server.mockReturnValueOnce('https://other.example');
  await runManual(job);
  for (const change of [
    { viewer: 'bob' },
    { workspace: 'personal' },
    { database: 'other' },
    { rule: 'update' },
    { revision: 6 },
    { row: '22222222-0ef1-490c-884a-df8dfee92f98' },
    { rowScope: job.row },
  ]) {
    await runManual({ ...job, ...change });
  }
  for (const args of run.mock.calls.slice(1)) expect(args[5]).not.toBe(original);
  await runManual(job);
  expect(run.mock.calls.at(-1)).toEqual(run.mock.calls[0]);
  await runManual(job);
  expect(run.mock.calls.at(-1)?.[5]).not.toBe(original);
});

it('expires abandoned attempts after an hour and releases revision conflicts immediately', async () => {
  const now = jest.spyOn(Date, 'now');

  try {
    now.mockReturnValue(1);
    run.mockRejectedValueOnce(new Error('Response lost'));
    await expect(runManual(job)).rejects.toThrow('Response lost');
    now.mockReturnValue(3600002);
    run.mockRejectedValueOnce({ code: 1008, message: 'Invalid request:automation_revision_conflict:outdated' });
    await expect(runManual(job)).rejects.toMatchObject({ code: 1008 });
    await runManual(job);
    expect(new Set(run.mock.calls.map((args) => args[5])).size).toBe(3);
  } finally {
    now.mockRestore();
  }
});
