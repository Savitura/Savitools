import { runSingleFlight, type InFlightGuard } from '@/lib/single-flight';

describe('runSingleFlight', () => {
  it('makes one call for repeated presses while saving', async () => {
    const guard: InFlightGuard = { current: false };
    let release!: () => void;
    const save = jest.fn(
      () => new Promise<void>((resolve) => { release = resolve; }),
    );

    const first = runSingleFlight(guard, save);
    const second = runSingleFlight(guard, save);
    const third = runSingleFlight(guard, save);
    expect(save).toHaveBeenCalledTimes(1);

    release();
    await Promise.all([first, second, third]);
    expect(guard.current).toBe(false);
  });

  it('releases the guard after a rejection so the user can retry', async () => {
    const guard: InFlightGuard = { current: false };
    const save = jest
      .fn<Promise<string>, []>()
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce('ok');

    await expect(runSingleFlight(guard, save)).rejects.toThrow('boom');
    expect(guard.current).toBe(false);
    await expect(runSingleFlight(guard, save)).resolves.toBe('ok');
    expect(save).toHaveBeenCalledTimes(2);
  });
});
