# Squeezeway Wall: starter

Next.js 15 (app router), Tailwind 4, shadcn/ui, a theme, the product shell
(sidebar and top bar), and an empty page inside it. Build the wall described in
`INSTRUCTIONS.pdf` in that page. How it is laid out, what an operator sees first,
and what they see at all are yours to decide.

## Run

    npm install
    cp .env.example .env.local        # points the dev server at the site server
    node ../server.js --data ../data/train_01 --app ./out   # the site server, in another terminal
    npm run dev                        # http://localhost:3000

The built wall is what we score:

    npm run build                      # writes a static export to out/
    node ../server.js --data ../data/train_01 --app ./out
    # http://localhost:8765/app/

`next.config.ts` sets the static export, the `/app` base path and `trailingSlash`.
Keep those three; the rest of the config is yours.

## What Is Here

    src/app/page.tsx                 the wall page, a client component, empty
    src/app/layout.tsx               the shell: sidebar, top bar, dark, system fonts
    src/components/shell/            the sidebar (navigation) and the top bar (site, user).
                                     Built quickly. If anything in it is wrong, fix it and say so.
    src/components/ui/               shadcn: button, badge, card, select, switch, tooltip, dialog,
                                     scroll-area, separator, sidebar, dropdown-menu, avatar, input,
                                     sheet, skeleton. Add more with `npx shadcn add`.
    src/app/globals.css              the theme. Squeezeway tokens (--det-cup, --det-hand,
                                     --det-shadow, --label-bg, --ok, --warn, --bad, --site-accent)
                                     are mapped into Tailwind: border-det-cup, text-ok, and so on.
    src/lib/types.ts                 shapes of the manifest and the records, as documented
    src/lib/site.ts                  where the site server is (same origin when built)

Nothing is wired: no manifest, no event stream, no clock, no video, no overlay, no
layout.

## Two Contexts

The wall is read two ways. Design for both:

- A 55-inch display on the wall, read from about 3 m by someone walking past.
- A 13-inch laptop at the desk, read up close by the same person settling the day.

Use the tokens and the shadcn primitives for every colour and control; add tokens
or components if you need them and say why in `NOTES.md`. Put each bay's cup count
in an element with `data-bay="<id>"` and `data-count="<n>"` so we can read
it.

## Hand In

The repository as it stands (without `node_modules` and `out/`) plus `NOTES.md`.
We run `npm install && npm run build` and serve `out/` at `/app/`.
