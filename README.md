# Our Family Tree

A private, local development app for recording and exploring both sides of a family. It starts with Rohit Kumar Vegesna; add parents, grandparents and other relatives, then connect them with parent/child or marriage relationships.

## Run locally

Requires Node.js 22.13 or newer and npm.

```powershell
npm install
$env:FAMILY_ADMIN_PASSWORD = Read-Host "Choose the admin password"
npm run setup-admin
Remove-Item Env:\FAMILY_ADMIN_PASSWORD
npm run dev
```

Open http://localhost:3000. Stop the server with Ctrl+C. Set `PORT` before starting to use a different port.

Run admin setup once before starting the server; it creates an ignored local password hash in `data\admin-auth.json` and refuses to overwrite an existing setup. The only username is `admin`. The configured password can be changed by stopping the server and replacing that file through setup. Sessions expire after eight hours or a server restart.

The SQLite database is stored in `data\family.sqlite` on this computer and is not committed to Git. Back up this file when the server is stopped to preserve your family data. Back up the admin configuration separately if you want to keep the same login. Visitors can read the entire tree and photos without signing in; only signed-in admins can change members or connections. The local server listens only on localhost. Anyone with access to this computer or database file may be able to read or change the data.

## Deploy to Vercel with Neon

The hosted app uses a separate PostgreSQL database; the local SQLite database is not uploaded or changed. The new production database starts empty.

1. In the Neon SQL editor, select the intended **production** branch and run the contents of [postgres-schema.sql](./postgres-schema.sql) once on the fresh database. Never run this against the local SQLite database.
2. In Vercel, add `DATABASE_URL` with the Neon **pooled** connection string and `FAMILY_ADMIN_PASSWORD` with a unique, strong password of at least 12 characters. Mark both sensitive, use the Production environment, and never commit or share their values. The username is `admin`; the local admin password does not apply to production. If you use preview deployments, configure a separate Neon branch and credentials for Preview.
3. Push the application code to GitHub and deploy from the repository root. The Vercel configuration selects the Other preset, builds the static site in `public`, and deploys the API as a function. After changing environment variables, redeploy.
4. Open the deployed site, sign in, and add your first person. Verify reads, edits, photos, and sign-out. Sessions are stored in PostgreSQL for eight hours and are shared across serverless instances. Changing the password does not immediately revoke existing sessions; delete the `sessions` table rows in Neon if immediate revocation is needed.

**Upgrading an existing Neon database:** run any new scripts in [migrations](./migrations) in the Neon SQL editor on the production branch, in order, **before** deploying the code that needs them. Fresh databases only need `postgres-schema.sql`. The local SQLite database upgrades itself when the server starts.

**Privacy:** the hosted tree, including contact numbers, and all photos are publicly readable by anyone who can reach the site, without signing in. The login protects editing only. Use separate access protection if the family information should not be public. The hosted app uses HTTPS-only session cookies and locks admin sign-in temporarily after five failed attempts. Configure backups and monitor Neon/Vercel usage before relying on the service.

## Using the tree

- When signed in, use **Add** in the top bar and choose **Family member** or **Connection**.
- The site opens in **Family** view, which shows one family at a time and needs no zooming on a phone or laptop. It starts with the oldest recorded couples. Click anyone to see their parents, spouses, brothers and sisters, and children; the line at the top leads back up, and **⌂ Start** returns to the beginning. A **Contact** menu with **Call** and **WhatsApp** appears when a contact number starting with `+` and the country code is recorded; a number without it shows just **Call**.
- **Full tree** shows the whole graph. The graph controls described below are there, and the browser remembers which view you used last.
- Add members and record their gender, life status, date of birth, current location, contact number, gothram, and birth order among siblings when known. The graph shows siblings eldest to youngest from left to right, using birth order first and then date of birth. For deceased members, you can record the date they died. For female members, you can also record their mother's maiden name. These details can be left blank, and life status is unknown by default. Graph cards use colors for male and female members; other or unspecified genders are neutral. Deceased cards are gray regardless of gender. A green outline marks the selected person.
- Mark a parent–child connection as **Adopted** when adding a relative or editing the connection. The graph draws adopted links dotted, separately from any birth parents.
- To look at one branch, select a person and choose **Descendants** (with their spouses) or **Ancestors**, using the round buttons under their card or the **Show** menu. **Back to family tree** restores the previous view.
- To reduce clutter, select a parent and use **Collapse branch** under their card. The family folds away and a **+N** badge shows how many people are hidden; click the badge to expand it. The full tree opens with only the oldest generation showing and nobody selected. **Next generation** opens one more level, with spouses; click a **+N** badge to open just one family. While anything is collapsed, **Expand all** restores everyone, and **Collapse all** returns to the oldest generation. Choosing a hidden person expands their branch. Collapsed branches reset when the page is reloaded.
- **Left to right view** turns the tree on its side: generations become columns, people stack downwards with the eldest on top, the mouse wheel scrolls, and Ctrl + wheel zooms. **Top down view** switches back. The browser remembers your choice.
- A tree too large to read on one screen opens zoomed in on the selected person. Drag to explore, or use ⛶ to see the whole tree.
- Optionally add a profile photo when adding or editing a member. JPEG, PNG, and WebP files up to 2 MB are supported. Photos appear in the graph and member details; select a details photo to view it larger. Photos can be replaced or removed and are stored in the same local database as the tree.
- Existing members start with gender unspecified. Previously saved maiden names are preserved when gender is unspecified or changed, and are shown again when female is selected.
- Add parent/child connections with the parent selected first, or marriage connections with an optional marriage date. Both maternal and paternal relatives use the same flexible graph; no branch needs to be chosen in advance.
- When connecting people, click a person field and type part of a name to search.
- Select a person and use the graph icons to add a relative, link an existing member, edit, or view details. Hover over an icon for its label. When adding a child, optionally select another existing person as the other parent. The graph shows each parent-child connection; marriage alone does not establish parentage.
- Select someone in the list or graph to center on them and see their details and connections. Click empty graph space to clear the selection without changing the current view. Use the search box above the graph to find a person by name and jump to them (it also works in full screen). The **Family members** panel has its own box that filters the list by name. Use the connection-depth selector to limit the graph, or select Everyone for the whole family. Drag to pan, scroll or use the zoom buttons to zoom, and use the fit button to see the visible graph. Use **Full screen** to expand the graph, and **Exit full screen** or Esc to return.
- The graph places parents above children and groups spouses on the same row where possible. Children with the same visible parents share a branch; dashed lines indicate marriages. Complex relationships can make alignment impossible; in that case, parent generations take priority and a warning is shown. With multiple spouses, not every marriage can necessarily be adjacent.
- Selecting a person highlights their visible descendant branches. When a shared branch starts at a marriage line, that marriage line is highlighted as part of the route; it does not mean the spouse is a descendant.
- Edit or remove members and connections from the selected person's details. Deleting a person also removes their connections, but not the other people.
- Use the theme button in the header to switch between light and dark mode. The choice is saved in the current browser.

Run the API tests with `npm test`.
