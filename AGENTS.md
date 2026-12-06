<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.
<!-- LOVABLE:END -->

## Oracle rules
- Customer API keys are stored only as SHA-256 hashes in `customers.json`; plaintext is returned once. Why: a leaked data file must not leak keys.
- Customer limits live in `oracle/src/customers.js` `PLANS`; `0` means unlimited. Why: one place for plan definitions shared by CLI, admin API and tests.
- Operators change customers via CLI then `systemctl reload` (SIGHUP flushes usage, re-reads file). Why: no restart, no lost counts.

## Dashboard architecture
- Keep asset presentation in `src/components/asset-dashboard.tsx` and browser-safe identity/formatting helpers in `src/lib/assets.ts`; read the configured oracle directly with customer keys held only in component memory. Why: the dashboard must reflect actual feed reports without storing customer credentials or coupling the UI to the standalone Node server.
