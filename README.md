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

The SQLite database is stored in `data\family.sqlite` on this computer and is not committed to Git. Back up this file when the server is stopped to preserve your family data. Back up the admin configuration separately if you want to keep the same login. Visitors can read the entire tree and photos without signing in; only signed-in admins can change members or connections. The server listens only on localhost. This development-only login is not suitable for production, and anyone with access to this computer or database file may be able to read or change the data. Use a stronger password than a short numeric one if you need meaningful protection.

## Using the tree

- Add members and record their gender, life status, date of birth, and current location when known. For female members, you can also record their mother's maiden name. These details can be left blank, and life status is unknown by default. Graph cards use colors for male and female members; other or unspecified genders are neutral. Deceased cards are gray regardless of gender. A green outline marks the selected person.
- Optionally add a profile photo when adding or editing a member. JPEG, PNG, and WebP files up to 2 MB are supported. Photos appear in the graph and member details; select a details photo to view it larger. Photos can be replaced or removed and are stored in the same local database as the tree.
- Existing members start with gender unspecified. Previously saved maiden names are preserved when gender is unspecified or changed, and are shown again when female is selected.
- Add parent/child connections with the parent selected first, or marriage connections with an optional marriage date. Both maternal and paternal relatives use the same flexible graph; no branch needs to be chosen in advance.
- Select a person and use the graph icons to add a relative, link an existing member, edit, or view details. Hover over an icon for its label. When adding a child, optionally select another existing person as the other parent. The graph shows each parent-child connection; marriage alone does not establish parentage.
- Select someone in the list or graph to center on them and see their details and connections. Click empty graph space to clear the selection without changing the current view. Search filters the list; use the connection-depth selector to limit the graph, or select Everyone for the whole family. Drag to pan, scroll or use the zoom buttons to zoom, and use the fit button to see the visible graph.
- The graph places parents above children and groups spouses on the same row where possible. Children with the same visible parents share a branch; dashed lines indicate marriages. Complex relationships can make alignment impossible; in that case, parent generations take priority and a warning is shown. With multiple spouses, not every marriage can necessarily be adjacent.
- Selecting a person highlights their visible descendant branches. When a shared branch starts at a marriage line, that marriage line is highlighted as part of the route; it does not mean the spouse is a descendant.
- Edit or remove members and connections from the selected person's details. Deleting a person also removes their connections, but not the other people.
- Use the theme button in the header to switch between light and dark mode. The choice is saved in the current browser.

Run the API tests with `npm test`.
