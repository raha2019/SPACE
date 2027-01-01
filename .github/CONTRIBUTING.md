<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../app/brand/logo-dark.svg">
  <img src="../app/brand/logo.svg" alt="SPACE" height="36">
</picture>

# Contributing to the SPACE standard library

The standard library (`standard-library/assets/`) is the shared list of makerspace
machines, furniture and safety items that every SPACE project can place. Anyone
can send new items or corrections; the maintainer reviews each one.

## Sending items

1. In SPACE, open **Library → Contribute…**.
2. Tick the items you made, or the standard items whose values you corrected.
   Give new items a category, and add a link to where the values come from
   (the maker's datasheet is best).
3. Download the .zip. Unzip it.
4. On GitHub, open [`standard-library/assets`](../standard-library/assets) → **Add file →
   Upload files**, and drag the folders from the zip (for example `laser/`) onto
   the page. GitHub makes your own copy (a fork) if you can't change this
   repository directly. Choose to start a pull request.
5. Paste the text from the Contribute page into the pull request and create it.

## What the check looks for

A check comments on your pull request within a minute or two. It asks that:

- only item files (`<category>/<id>.json`) change, nothing in `versions/`,
  `index.json` or `categories.json`;
- each file passes the library's rules (the same as `npm run assets:index`);
- a changed item is made from the version the library has now, with its
  `rev` and `history` left as they were;
- a new item uses an id the library doesn't have yet;
- you agree to publish the values under CC BY 4.0.

Fix what it lists and upload the files again to the same pull request.

## When it is merged

Each changed item becomes its next version and each new item version 1,
credited to you (the pull request's author) and to the maintainer who approved
it. Old versions are kept in `versions/`, so projects can stay on, or go back
to, any version.

Library data is licensed under [CC BY 4.0](../standard-library/LICENSE.md).

## Working on the app

Code changes are welcome too. The [README](../README.md#contribute) has the setup and test
commands. The code is licensed under [GNU AGPL-3.0](../LICENSE), and code you send is
contributed under that same license. Send only work you have the right to share.
