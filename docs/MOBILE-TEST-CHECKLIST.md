# Android test checklist (needs a real device)

This build has not been run on a physical Android phone: the agent only has a headless browser.
Everything below is a manual pass for the owner, on the phone's browser (Chrome), against
https://earnhub-f3q.pages.dev/ (or the Worker URL).

1. **Open the site** — dark theme renders, no horizontal scrolling, bottom tab bar reachable with the thumb.
2. **Register** — new email + password (10+ chars, letter and number). Expect: lands on the dashboard, balance $0.00.
3. **Log out** — "Sign out" in the top bar; the app returns to the landing page.
4. **Log in** — same credentials; dashboard shows the same balance.
5. **Dashboard** — balance, "earned today", daily cap bar, provider chips all say "not enabled".
6. **Tasks** — claim "Add your country to your profile" after setting the country in Profile; balance increases by $0.20 and the task shows "completed".
7. **Replay check** — refresh the Tasks page; the claim button must not come back for that task.
8. **Wallet** — the ledger shows one "Task reward +$0.20" row; "Request withdrawal" is disabled.
9. **Referrals** — the code is visible and Copy works; no bonus is paid before a friend completes a task.
10. **Profile** — change the display name; save; reload and confirm it stuck.
11. **Rotate** — turn the phone to landscape and back; layout stays usable.
12. **Slow network** — enable airplane mode and open a page: the app must show an offline banner, not a blank screen.

Report anything that differs, with a screenshot and the time it happened.
