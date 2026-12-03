// Progress lines for long-running commands. They go to stderr so --json output on stdout stays clean;
// QEH_QUIET=1 silences them.
export function progress(message: string): void {
  if (process.env.QEH_QUIET) return;
  process.stderr.write(`[${new Date().toISOString().slice(11, 19)}] ${message}\n`);
}
