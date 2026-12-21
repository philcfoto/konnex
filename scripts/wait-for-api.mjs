// Waits until the Konnex API serves the routes this storefront needs.
// A merge starts the API deploy (GitHub Actions) and the storefront build
// (Amplify) together, and the build reads the catalogue from the API. If the
// API never catches up the build fails and the shop stays on its last version.
const url = `${(process.env.KONNEX_API_URL ?? "").replace(/\/+$/, "").trim()}/catalogue/nav`;
const deadline = Date.now() + 22 * 60_000;

for (;;) {
  let why;
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(20_000) });
    if (r.ok) break;
    why = `HTTP ${r.status}`;
  } catch (e) {
    why = String(e?.cause?.code ?? e?.message ?? e);
  }
  if (Date.now() > deadline) {
    console.error(`${url} is not ready after 22 minutes (${why}). Check the Deploy workflow, then redeploy the storefront.`);
    process.exit(1);
  }
  console.log(`Waiting for the API deploy: ${why}`);
  await new Promise((r) => setTimeout(r, 30_000));
}
console.log("The API is ready.");
