# Dependency review input

This is a parent-collected input for the independent Reviewer, not a final security verdict. Product baseline: `0ca92d01bbeea8b0d093dfdbb11370edeb9430e5`.

After the coordinated React / React DOM / RSC patch to exact 19.2.8, `npm audit --omit=dev --json` exited 1 with five high package entries and no critical entries. The prior direct RSC Server Functions advisory is absent. Do not claim an audit-clean dependency tree.

| Entry | Observed dependency/use | Assessment to confirm |
|---|---|---|
| image-size 2.0.2; vinext beta.5 | Vinext imports image-size in `dist/server/metadata-route-build-data.js`, which reads local metadata files at generation time. | Supplied site has no user image upload. Confirm no untrusted runtime parser path before treating this build-time dependency as a launch blocker. |
| undici 7.24.8 | Installed through shadcn → dotenvx. Another shadcn path uses patched 7.29.1. | Application uses Worker fetch for the model; inspect whether this CLI dependency is absent from runtime code. |
| ws 8.18.0 | Installed through LangChain core → langsmith. | Application has no WebSocket feature. Check whether any vulnerable parser is reachable through enabled tracing or runtime endpoints. |
| vite 8.0.13 | Audit reports Windows UNC / alternate-path development-server advisories. | Current development host is macOS, production is Worker. Confirm platform/reachability bounds. |

No broad `npm audit fix` or framework upgrade was performed. Any targeted fix should be implemented by Luna / Max and revalidated against its affected runtime surface.

Commands observed: `npm ls image-size undici ws --all --omit=dev` exited 0; audit exited 1 because the remaining advisories are present. Full audit JSON is a temporary local artifact and contains package metadata, not application credentials.
