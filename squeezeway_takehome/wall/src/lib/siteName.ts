// The site id from /manifest, for the shell (the top bar sits outside the wall's runtime provider).
import { create } from "zustand";

export const useSiteName = create<{ site: string | null }>(() => ({ site: null }));
export const setSiteName = (site: string | null) => useSiteName.setState({ site });
