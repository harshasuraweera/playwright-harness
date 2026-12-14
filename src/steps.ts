// Runtime entry "@harshasuraweera/playwright-harness/steps": style-neutral step definitions shared by the Playwright and Gherkin renderers.
// Kept free of other harness imports so tests load nothing but this file.
import type { PlaywrightTestArgs, PlaywrightTestOptions, PlaywrightWorkerArgs, PlaywrightWorkerOptions } from '@playwright/test';

export type StepFixtures = PlaywrightTestArgs & PlaywrightTestOptions & PlaywrightWorkerArgs & PlaywrightWorkerOptions;

export interface StepDefinition<A extends unknown[] = unknown[], F = StepFixtures> {
  readonly qehStep: true;
  /** Cucumber expression, e.g. 'I add {string} to the list'. Matched against canonical step text. */
  readonly pattern: string;
  /**
   * Callers pass only the fixtures the body destructures (that is how Playwright and playwright-bdd decide
   * which fixtures to set up), so the callable accepts a subset while the body keeps full fixture types.
   */
  readonly fn: (fixtures: Partial<F>, ...args: A) => Promise<void>;
}

/** Destructure the fixtures you use in the first parameter, as in a Playwright test: async ({ page }, text) => … */
export function defineStep<A extends unknown[] = [], F = StepFixtures>(pattern: string, fn: (fixtures: F, ...args: A) => Promise<void>): StepDefinition<A, F> {
  return { qehStep: true, pattern, fn: fn as (fixtures: Partial<F>, ...args: A) => Promise<void> };
}

export function isStepDefinition(value: unknown): value is StepDefinition {
  return !!value && typeof value === 'object' && (value as StepDefinition).qehStep === true;
}
