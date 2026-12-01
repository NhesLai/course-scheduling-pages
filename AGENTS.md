# Release workflow

- The canonical source repository is `NhesLai/course-scheduling-pages`.
- Keep the user's existing browser data and the Cloudflare production database private.
- Public testing uses `NhesLai/course-scheduling-playground` with `APP_TARGET=public`, fictional demo data, and its own IndexedDB namespace. It must never call the production database.
- For every future update: implement and run the relevant tests, commit source to GitHub, publish the public trial workflow with the exact source SHA, and verify the visible behavior and published `release.json`.
- Deploy Cloudflare production only after the GitHub test version has been verified. Use `npm run release:check -- <full-source-sha>` and deploy that same SHA. Do not enable automatic production deployment on pushes to `main`.
- Cloudflare production uses `APP_TARGET=cloud`, a single owner login with hashed credentials and HttpOnly cookies (or explicitly configured Access), and the production D1 binding. Never put credentials, real school backups, `.dev.vars`, or `.qa` into GitHub.
- New database migrations must preserve current data. Exercise migrations locally before applying remotely.
