# Sports Gallery

Kheladhular jinisher online dokan: ekta website, ja phone-e duita alada app hishebe bosano jay.

- Sports Gallery (`/`): customer product khoje, flash sale ar voucher ney, order dey, order-er khoj ney, review dey.
- Sports Gallery Malik (`/malik`): password diye dhuke malik order, stock, bikrir hishab, cash memo, product-er chobi, dam, char ar offer shamlay.

Status: prototype. Product, dam, chobi shob nomuna. Ekhono kono server-e chalu kora hoyni.

## Folders

- `public/`: the pages of both apps (plain HTML, CSS, JavaScript). `app.js` is shared; `malik.html` opens it as the owner's app.
- `public/photos/`: sample photos, with credits in `CREDITS.txt`
- `src/worker.js`: the server, for Cloudflare Workers with a D1 database
- `demo/`: a stand-in for the server, so the pages run in one browser with no real orders
- `test/`: server tests

## Run it

    npm install
    echo "ADMIN_PASSWORD=test-password-1" > .dev.vars
    npm run dev      # http://localhost:8787, owner's app at /malik
    npm test         # in a second terminal, needs an empty local database

The browser-only demo: `sh demo/build.sh`, then serve `dist-demo`.

## Put it online

    npx wrangler login
    npm run deploy
    npx wrangler secret put ADMIN_PASSWORD

The first deploy creates the database. Then open `/malik`, delete the sample products, and fill in the shop's phone, delivery charges and bKash or Nagad number.

Notes:

- Installing and notifications need the live https address. On iPhone the customer first adds the app to the home screen.
- If the customer app is already on a phone, that phone's browser may not offer the owner's app by itself. Use the browser menu's "Add to Home screen" on `/malik`.
- Push delivery to a real phone has not been tested yet.
- A customer has no password account: orders are remembered on the phone, or found by order number and phone number.

Not built yet: checking bKash or Nagad payments automatically (the owner matches the transaction ID by hand), profit figures, staff logins, and stock per size.
