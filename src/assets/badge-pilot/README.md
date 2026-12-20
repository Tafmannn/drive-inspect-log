# Metallic badge pilot

These four WebP files are generated design concepts for internal staging review. They are not approved manufacturer artwork. Before any wider release, verify geometry, lettering and permitted use, and replace the concepts with cleared assets. No external logo service is involved.

Use the existing isolated staging configuration with VITE_APP_ENV=staging and explicitly set VITE_VEHICLE_BADGES_ENABLED=true at build time. Omit the opt-in and rebuild to withdraw the pilot. This is a build switch, so old offline clients need to refresh to receive a changed build. Never change a production target to simulate staging.

Review the compact job header and driver and admin cards. Check BMW, Mercedes-Benz, Porsche, Land Rover, an unknown make and a missing make. Confirm the original plate, evidence and actions remain accessible. Expand the illustration when present. Test cold and warm offline use, the installed iOS PWA and narrow screens before widening the pilot. The four small images are inline in the enabled build, so they travel with the component code. Reassess bundling before adding more brands.
