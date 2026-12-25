---
name: ship
description: Check the current changes, commit them to a branch and push for review. Merges to production only after the owner says yes.
disable-model-invocation: true
---

Take the current changes from "works here" to "ready to go live". Notes from the
owner, if any: $ARGUMENTS

1. **Look.** Read `git status` and the full diff against `origin/main`. If it
   holds unrelated changes, ask which to ship. Stop if you see a secret.
2. **Check.** Run `npm run build` (it runs the tests first). If `.env.local` is
   missing, set placeholder values for the two `NEXT_PUBLIC_SUPABASE_*`
   variables for that command. Fix what the change broke; never skip or weaken a
   test to get a pass. New logic in `lib/` or `app/api/` needs a test.
3. **Review.** Reread the diff for bugs, and for these in particular:
   - A route that calls Claude without `refuseAiAccess`
   - A new table without RLS and an owner policy
   - A changed cached route without a new VERSION in `public/sw.js`
   - Anything in `CLAUDE.md` that is no longer true
4. **See it.** If the interface changed, run the app and look at it at iPhone
   size. Say so if a screen could not be reached, for example behind sign-in.
5. **Push.** If on main, make a branch first. Commit with a message that says
   what changed for the user, then push the branch.
6. **Report**, briefly: what changed, what was checked and what was not, and
   anything the owner must do first, such as adding a variable in Vercel. Say in
   plain words what a new `schema_vN.sql` will do to the live database. If it
   needs an `-- approved:` line, ask for that by itself.
7. **Ask** whether to merge to main, which puts it live. Merge only on a clear
   yes given after that report, and only once any step from 6 is done. Afterwards,
   check that the deployment succeeded.
