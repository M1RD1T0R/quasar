# Put the QUASAR showcase on GitHub Pages

This folder holds a one-page showcase of the app: what it does, real screenshots,
and how it is built. It is a single self-contained `index.html` — the screenshots
are embedded in the file, so there is nothing else to upload and no external
assets to break.

**Important:** this page is a *showcase*. GitHub Pages serves static files only,
so it cannot run the chat server, the database or the live sockets. The app
itself runs on a Node host. The "Open the app" button links to the live server.

## Steps

1. Create a repository on github.com — for example `quasar`. Public, free.
2. Upload the project files, keeping `docs/index.html` inside a `docs` folder.
   GitHub's browser upload takes files up to 25 MiB each, 100 at a time.
3. In the repository, open **Settings → Pages**.
4. Under **Build and deployment**, set **Source** to **Deploy from a branch**.
5. Set **Branch** to `main` and the folder to **/docs**, then **Save**.
6. Wait a minute or two. The address appears at the top of that page:
   `https://YOUR-USERNAME.github.io/quasar/`

That address is free, has no credit system, and stays up.

## Add the source button

Near the bottom of `index.html` there is one line:

```js
var REPO = "";
```

Put your repository address between the quotes and the "Source on GitHub"
button appears in the header. Leave it empty and the button stays hidden.

## Change the app link

The "Open the app" button points at the current deployment. Search for
`quasar-chats.netlify.app` in `index.html` and replace it if the app moves to a
new host.

## Updating the screenshots

The images are embedded as base64 inside `index.html`. To swap them, replace the
long string after `src="data:image/webp;base64,` with a new one. Any image
encoder or online base64 tool can produce that string.
