export default {
  paths: ["features/**/*.feature"],
  import: ["features/support/**/*.ts", "features/steps/**/*.ts"],
  format: ["progress-bar", "summary", "html:reports/cucumber.html"],
  formatOptions: { snippetInterface: "async-await" },
  // Scenarios mostly wait on queues and Workers AI, so run 4 at once.
  parallel: 4,
};
