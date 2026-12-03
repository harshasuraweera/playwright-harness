// pattern: page-object
// title: Page object that initialises locators in the constructor (safe with useDefineForClassFields, Playwright 1.65+)
// topics: page object, POM, class fields, useDefineForClassFields, constructor, Locator
import { expect, test, type Locator, type Page } from '@playwright/test';

// Since 1.65 class fields follow useDefineForClassFields, so a field initializer such as
// `readonly submit = this.page.getByRole(...)` runs before the parameter property is set and throws.
// Declare the fields and assign them in the constructor instead.
class LoginPage {
  readonly page: Page;
  readonly username: Locator;
  readonly password: Locator;
  readonly submit: Locator;

  constructor(page: Page) {
    this.page = page;
    this.username = page.getByLabel('Username');
    this.password = page.getByLabel('Password');
    this.submit = page.getByRole('button', { name: 'Sign in' });
  }

  async signIn(user: string, pass: string): Promise<void> {
    await this.username.fill(user);
    await this.password.fill(pass);
    await this.submit.click();
  }
}

test('page object drives a sign-in form', async ({ page }) => {
  await page.setContent(`
    <form onsubmit="event.preventDefault(); document.body.innerHTML = '<h1>Welcome</h1>'">
      <label>Username <input name="u"></label>
      <label>Password <input name="p" type="password"></label>
      <button>Sign in</button>
    </form>
  `);
  await new LoginPage(page).signIn('synthetic-user', 'synthetic-pass');
  await expect(page.getByRole('heading', { name: 'Welcome' })).toBeVisible();
});
