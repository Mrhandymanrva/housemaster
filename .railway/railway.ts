import { defineRailway, github, project, service } from "railway/iac";
// This repository manages only its own resources in the environment. Other
// repositories export their own partial name.
// See https://docs.railway.com/infrastructure-as-code#multi-repo-projects
export const partial = "housemaster";
export default defineRailway(() => {
  const housemaster = service("housemaster", {
    source: github("Mrhandymanrva/housemaster", { branch: "main", checkSuites: false }),
    build: { buildEnvironment: "V3", builder: "DOCKERFILE", dockerfilePath: "Dockerfile" },
    start: "node server/index.js",
    healthcheck: "/api/health",
    healthcheckTimeout: 120,
    // `railway config migrate` (CLI 5.71.0) dropped these two from the old
    // railway.json. The service had ON_FAILURE with 10 retries of its own, so
    // without them the move would have quietly doubled the retry count.
    deploy: { restartPolicyType: "ON_FAILURE", restartPolicyMaxRetries: 5 },
    replicas: { "sfo": 1 },
  });

  return project("Housemaster", {
    variables: { managed: false },
    resources: [housemaster],
  });
});
