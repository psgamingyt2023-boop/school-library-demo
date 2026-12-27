# School library — trial demo, no server

The library app as plain web pages: double-click `index.html` and it runs. There
is no server, no database, no build step and no login to set up.

- **Data lives in this browser**, on this device, in `localStorage`. Nothing is
  sent anywhere.
- **It opens with sample books and issues** the first time, so the screens have
  something real in them. Everything in the sample library is invented.
- **Import** (bottom of the window) takes `library-records.json` from the
  Windows app and loads it in. **Download records** writes the same file back out.
- **Teacher and Student** work as in the app: Teacher needs the password
  `BPS` / `LIB2026`, Student opens the catalogue. In this demo the password is
  checked in the page itself, so it is a divider, not real security.
- The year and class filters, the counts line, the status chips, the Excel
  download and the phone layout are the same code as the installed app.

## Putting it online

The whole folder is the site. On GitHub, in a public repository, open
**Settings → Pages**, set the source to the branch and the `/ (root)` folder, and
it is live at `https://<user>.github.io/<repo>/`. No build, no configuration,
and it works from a subfolder because every path in `index.html` is relative.

Any static host does the same: drag the folder onto Netlify, Cloudflare Pages or
Vercel and it works.

## Files

```
index.html            the screens
assets/app.js         the app: books, issue, records, catalogue
assets/storage.js     where the data is kept (this browser)
assets/demo.js        the sample library, and import / export
assets/xlsx.js        the Excel writer
assets/styles.css     the styling
```

`assets/app.js` and `assets/storage.js` are the same files the Windows app runs,
with only the storage key changed, so the two cannot drift apart.
