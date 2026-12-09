// Plausible's tracking script, for every full page's <head>. Pure: the web adapter passes the
// script's URL in, from PLAUSIBLE_SCRIPT_URL. Without a URL, a page tracks nothing.

import { raw } from "hono/html";

/** Queues calls to `plausible` until its script has loaded, then starts it (Plausible's own snippet). */
const INIT =
    "window.plausible=window.plausible||function(){(plausible.q=plausible.q||[]).push(arguments)}," +
    "plausible.init=plausible.init||function(i){plausible.o=i||{}};plausible.init()";

/** A full page's Plausible script URL, if it has one. */
export interface Tracked {
    plausibleScriptUrl?: string;
}

/** Plausible's script and its start, or nothing without a script URL. */
export const Plausible = ({ scriptUrl }: { scriptUrl?: string }) =>
    scriptUrl ? (
        <>
            <script async src={scriptUrl}></script>
            <script>{raw(INIT)}</script>
        </>
    ) : null;
