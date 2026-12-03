# Playwright {{VERSION}} cheat sheet

Distilled by the harness for generated code. It points to the knowledge base rather than copying it: run `npx qeh kb search "<topic>"` for the full documentation of the installed version. Verified examples are in `patterns/`.

## Locators

- Prefer, in order: `getByRole(role, { name })`, `getByLabel`, `getByPlaceholder`, `getByText`, `getByTestId`. Use `locator(css)` only when no user-facing attribute exists.
- Narrow with `.filter({ hasText })`, `.filter({ has: locator })` and chaining; never positional CSS (`:nth-child`), `nth()` without a stated reason, or long XPath.
- Locators are lazy and strict: an action on a locator matching several elements fails. Make it unique instead of taking `first()`.

## Assertions

- Use web-first assertions that retry: `await expect(locator).toBeVisible()`, `toHaveText`, `toHaveValue`, `toHaveCount`, `toBeEnabled`, `await expect(page).toHaveURL()`, `toHaveTitle`.
- Non-UI conditions: `await expect.poll(() => value).toBe(x)` or `await expect(async () => { ... }).toPass()`.
- Never `page.waitForTimeout()` and never assert on `await locator.isVisible()` snapshots.
- API responses: `await expect(response).toBeOK()`.

## Structure

- Page objects: declare fields and assign them in the constructor. Field initializers that read constructor parameter properties break from 1.65 (see `patterns/page-object.spec.ts`).
- Fixtures through `test.extend`; teardown runs after `await use(value)` returns.
- Tags: `test('title', { tag: '@smoke' }, ...)`; case and rule IDs as annotations and `@TC-...` tags.
- Authentication: one `storageState` file per role from a setup project; never log in through the UI in every test.

## Network and time

- `page.route(url, route => route.fulfill({ json }))` for third-party or unstable dependencies; `page.waitForResponse(url)` to await a call.
- `page.clock.setFixedTime(date)` or `page.clock.install()` plus `fastForward()` for time-dependent behaviour.

{{GENERATED}}
