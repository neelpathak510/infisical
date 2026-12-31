export type TShutdownLogger = {
  error: (obj: unknown, msg?: string) => void;
};

export type TShutdownStep = {
  name: string;
  run: () => Promise<unknown>;
};

export const shutdownWithDeadline = async ({
  steps,
  timeoutMs,
  logger,
  exit = (code) => {
    process.exit(code);
  }
}: {
  steps: TShutdownStep[];
  timeoutMs: number;
  logger: TShutdownLogger;
  exit?: (code: number) => void;
}): Promise<void> => {
  let currentStep = steps[0]?.name ?? "shutdown";
  let timeoutHandle: ReturnType<typeof setTimeout> | undefined;

  const timeoutPromise = new Promise<"timeout">((resolve) => {
    timeoutHandle = setTimeout(() => resolve("timeout"), timeoutMs);
  });

  const runSteps = async () => {
    for (const step of steps) {
      currentStep = step.name;
      // eslint-disable-next-line no-await-in-loop
      await step.run();
    }
    return "ok" as const;
  };

  const stepsPromise = runSteps();
  stepsPromise.catch(() => undefined);

  try {
    const result = await Promise.race([stepsPromise, timeoutPromise]);
    if (result === "timeout") {
      logger.error(
        { step: currentStep, timeoutMs },
        `Shutdown timed out after ${timeoutMs}ms while waiting for "${currentStep}"`
      );
      exit(1);
      return;
    }
    exit(0);
  } catch (err) {
    logger.error(err, `Shutdown failed while waiting for "${currentStep}"`);
    exit(1);
  } finally {
    if (timeoutHandle) clearTimeout(timeoutHandle);
  }
};

export const registerGracefulShutdown = ({
  steps,
  timeoutMs,
  logger,
  exit
}: {
  steps: TShutdownStep[];
  timeoutMs: number;
  logger: TShutdownLogger;
  exit?: (code: number) => void;
}) => {
  let started = false;

  const onStopSignal = () => {
    if (started) return;
    started = true;
    void shutdownWithDeadline({ steps, timeoutMs, logger, exit });
  };

  process.on("SIGINT", onStopSignal);
  process.on("SIGTERM", onStopSignal);
};
