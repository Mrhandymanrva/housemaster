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
    // `railway config migrate` (CLI 5.71.0) drops these two from railway.json.
    // The service's own dashboard setting is ON_FAILURE with 10 retries, so
    // without them the cutover would quietly double the retry count.
    deploy: { restartPolicyType: "ON_FAILURE", restartPolicyMaxRetries: 5 },
    replicas: { "sfo": 1 },
  });

  return project("Housemaster", {
    variables: { managed: false },
    resources: [housemaster],
  });
});
