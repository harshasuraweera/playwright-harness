import { createHmac } from 'node:crypto';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { createInterface } from 'node:readline/promises';
import type { Browser, BrowserContext, Page } from 'playwright-core';
import { resolveSecret } from '../core/secrets.ts';
import { secretNeed } from '../core/needs.ts';
import type { Need } from '../core/result.ts';

// Sign-in for discovery (FR-DIS-01): form login, TOTP, one-time interactive login; sessions are saved
// per role as storageState in apps/<app>/auth/ (git-ignored) and reused while fresh (FR-DATA-07).

export function totp(secretBase32: string, now = Date.now(), step = 30, digits = 6): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const ch of secretBase32.replace(/[\s=]/g, '').toUpperCase()) {
    const v = alphabet.indexOf(ch);
    if (v < 0) throw new Error('TOTP secret is not valid base32');
    bits += v.toString(2).padStart(5, '0');
  }
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(now / 1000 / step)));
  const h = createHmac('sha1', key).update(counter).digest();
  const off = h[h.length - 1]! & 0xf;
  const code = ((h.readUInt32BE(off) & 0x7fffffff) % 10 ** digits).toString();
  return code.padStart(digits, '0');
}

export interface RoleCredentials {
  username: string;
  password: string;
  totp?: string;
}

export function freshSession(file: string, maxAgeHours = 12): boolean {
  return existsSync(file) && Date.now() - statSync(file).mtimeMs < maxAgeHours * 3600_000;
}

// Where sign-in starts: discovery.loginUrl when set, otherwise the first start path, from which the
// app's own redirects (to its login page or an identity provider) are followed.
export function loginEntry(cfg: { discovery: { loginUrl: string; startPaths: string[] } }, baseUrl: string): string {
  return new URL(cfg.discovery.loginUrl || cfg.discovery.startPaths[0] || '/', baseUrl).href;
}

const SIGN_IN = /^\s*(log\s*-?\s*in|sign\s*-?\s*in)\b/i;
const USERNAME = 'input[type="email"]:visible, input[autocomplete="username"]:visible, input[name*="user" i]:visible, input[name*="email" i]:visible, input[name*="login" i]:visible';

// Reaches the sign-in form the way a person would: wait for the app to redirect there by itself, else
// follow a visible "Log in" or "Sign in" link or button. True once a password or username field shows.
export async function reachLoginForm(page: Page): Promise<boolean> {
  const field = page.locator(`input[type="password"]:visible, ${USERNAME}`).first();
  if (await field.waitFor({ timeout: 10_000 }).then(() => true, () => false)) return true;
  const link = page.getByRole('link', { name: SIGN_IN }).or(page.getByRole('button', { name: SIGN_IN })).first();
  if (!(await link.count())) return false;
  await link.click();
  return field.waitFor({ timeout: 15_000 }).then(() => true, () => false);
}

async function fillLogin(page: Page, creds: RoleCredentials): Promise<void> {
  if (!(await reachLoginForm(page))) throw new Error(`no sign-in form found from ${page.url()}; set discovery.loginUrl, or sign in by hand with "npx qeh auth login"`);
  const password = page.locator('input[type="password"]:visible').first();
  let userFilled = false;
  // Username-first flows (many identity providers): submit the username, then wait for the password page.
  if (!(await password.count())) {
    const first = page.locator(USERNAME).first();
    await first.fill(creds.username);
    await first.press('Enter');
    userFilled = true;
    if (!(await password.waitFor({ timeout: 15_000 }).then(() => true, () => false))) throw new Error(`no password field after submitting the username at ${page.url()}; this sign-in may need "npx qeh auth login"`);
  }
  if (!userFilled) {
    // The username is the visible text-like input in the same form before the password field.
    const form = page.locator('form', { has: password }).first();
    const scope = (await form.count()) ? form : page.locator('body');
    const user = scope.locator('input:visible:not([type="password"]):not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="submit"])').first();
    await user.fill(creds.username);
  }
  await password.fill(creds.password);
  await password.press('Enter');
  await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => undefined);
  if (creds.totp) {
    const code = page.locator('input[autocomplete="one-time-code"]:visible, input[name*="otp" i]:visible, input[name*="code" i]:visible').first();
    if (await code.count()) {
      await code.fill(totp(creds.totp));
      await code.press('Enter');
      await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => undefined);
    }
  }
  if (await page.locator('input[type="password"]:visible').count()) throw new Error('still on the sign-in form after submitting; check the credentials');
}

// Preflight: one secret need per unset credential reference of the given roles.
export function roleSecretNeeds(roles: Record<string, { username: string; password: string; totp?: string }>, names: string[]): Need[] {
  const needs: Need[] = [];
  for (const name of names) {
    const role = roles[name];
    if (!role) continue;
    for (const [field, ref] of [['username', role.username], ['password', role.password], ['TOTP secret', role.totp]] as const) {
      if (ref?.startsWith('env:') && !process.env[ref.slice(4)]) needs.push(secretNeed(ref, `${field} for role "${name}"`));
    }
  }
  return needs;
}

export function credentialsFor(role: { username: string; password: string; totp?: string }, name: string): RoleCredentials {
  const username = resolveSecret(role.username);
  const password = resolveSecret(role.password);
  if (!username || !password) throw new Error(`credentials for role "${name}" are not set (${role.username}, ${role.password}); add them to .env`);
  const t = role.totp ? resolveSecret(role.totp) : undefined;
  return { username, password, ...(t ? { totp: t } : {}) };
}

export async function signIn(browser: Browser, loginUrl: string, creds: RoleCredentials, stateFile: string, maxAgeHours = 12): Promise<BrowserContext> {
  if (freshSession(stateFile, maxAgeHours)) return browser.newContext({ storageState: stateFile });
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(loginUrl, { waitUntil: 'domcontentloaded' });
  await fillLogin(page, creds);
  mkdirSync(dirname(stateFile), { recursive: true });
  await ctx.storageState({ path: stateFile });
  await page.close();
  return ctx;
}

// SSO or MFA without a TOTP secret: a person signs in once in a visible browser and the session is saved.
export async function interactiveSignIn(browserType: { launch(o: object): Promise<Browser> }, loginUrl: string, stateFile: string): Promise<void> {
  const browser = await browserType.launch({ headless: false });
  try {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.goto(loginUrl);
    const rl = createInterface({ input: process.stdin, output: process.stderr });
    await rl.question('Sign in in the browser window (navigate to the sign-in page if it does not open by itself), then press Enter here to save the session… ');
    rl.close();
    mkdirSync(dirname(stateFile), { recursive: true });
    await ctx.storageState({ path: stateFile });
  } finally {
    await browser.close();
  }
}
