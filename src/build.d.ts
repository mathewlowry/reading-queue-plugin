/**
 * Build stamp, replaced at bundle time by esbuild's `define`.
 *
 * It lives in `main.js`, whereas the version number lives in `manifest.json`.
 * That is the whole point: the two files travel between devices separately,
 * and showing both side by side is what tells you whether a device has the
 * new code, the new manifest, or one without the other.
 */
declare const __BUILD_STAMP__: string;
