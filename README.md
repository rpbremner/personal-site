# personal-site

The personal site published at https://www.robbremner.com. It's built with [Eleventy](https://www.11ty.dev/) and published by GitHub Pages: every push to `main` rebuilds and publishes the site (see `.github/workflows/pages.yml`).

## Adding things

Each item is one Markdown file. The file name sets the date and the web address: `2026-12-10-my-title.md` is published at `/writing/my-title/`.

**Writing** (`src/writing/`):

```markdown
---
title: The title
date: 2026-12-10
summary: One or two sentences shown in lists and under the title.
---
The text, in Markdown.
```

**Research** (`src/research/`): the same, plus

```markdown
authors: Rob Bremner and Coauthor Name
venue: Journal or conference name
pdf: /assets/papers/paper.pdf    # optional; put the file in src/assets/papers/
doi: 10.1234/example             # optional
```

For a paper published elsewhere, add `permalink: false` and `link:` with the paper's web address. It then gets no page here: its title on the Research page links straight to `link`.

**Miscellaneous** (`src/misc/`): the same as writing, plus

```markdown
kind: Game          # or Music, Project, anything
image: /assets/img/picture.png
imageAlt: What the picture shows
link: https://tilebury.robbremner.com/   # optional button
linkLabel: Play Tilebury                 # the button's text
```

For something that has its own website, such as a game, add `permalink: false` and leave out `linkLabel`. It then gets no page here: its whole row on the Miscellaneous page links straight to `link`. The "No Thank You" button at the end of that page is in `src/misc/index.njk`.

**About**: edit `src/about.md`.

## Settings

- Site name and description: `src/_data/site.json`.
- Menu, and the short descriptions under the links on the home page: `src/_data/nav.json`.
- Design: `src/assets/css/style.css`, a late-1990s download-site look of silver tables on a steel-blue page. Fonts are self-hosted (`src/assets/fonts/`, SIL Open Font License); `tools/fetch_fonts.py` re-downloads them.
- Flames: the small button at the bottom right of every page sets the site name on fire, in the style of a late-1990s dark fantasy game logo (`src/assets/js/flames.js`, the site's only script, plus a short script in `base.njk` that applies the setting before the page is drawn). Each browser remembers the choice in local storage, so the name stays lit on every page until the button is pressed again. Visitors who ask for reduced motion get flames that hold still, and without JavaScript the button doesn't appear.
- While the site holds placeholder text, `src/_includes/layouts/base.njk` asks search engines not to list it (`noindex`). Remove that line when real content is up.

## Working on it locally

```
npm ci
npm start
```

Then open http://localhost:8080.

## Updating Eleventy or other dependencies

Change the version in `package.json`, then run the **Update lock file** workflow from the Actions tab. It regenerates `package-lock.json` on GitHub and commits it. Then run **Build and publish** (or push any change) to publish with the new versions.

## Credits

The site name is set in Russo One (in Cinzel while it's on fire) and everything else in Arimo, all under the SIL Open Font License.
