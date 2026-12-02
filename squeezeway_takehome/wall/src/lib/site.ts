// Where the site server lives. In the built wall (served by the site server at /app/)
// this is the same origin, so relative URLs work. In `next dev` the wall runs on
// :3000 and the site server on :8765, so set NEXT_PUBLIC_SITE_API=http://localhost:8765
// (see .env.example). The server allows cross-origin requests.
export const SITE_API = process.env.NEXT_PUBLIC_SITE_API ?? "";

export const siteUrl = (path: string) => `${SITE_API}${path}`;
